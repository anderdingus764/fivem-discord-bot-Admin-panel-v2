Players = { pending = {} }

local SLOW = 15000
local details = {}

local function base(person, marks)
    local src = person.src
    return {
        id = People.id(person), name = person.name, character = person.character, group = person.group, ping = src and GetPlayerPing(tostring(src)) or 0,
        joinedAt = person.joinedAt, rank = src and person.rank or nil, isNew = person.isNew == true, report = src and marks[src] or nil,
        warnings = person.warnings, frozen = src ~= nil and Moves.frozen[src] ~= nil,
    }
end

Panel.topics.players = {
    permission = 'players.view',
    every = 3,
    run = function(src)
        if Access.can(src, 'reports.view') then Reports.open(src) end
        local marks, list = Access.can(src, 'reports.view') and Reports.marks() or {}, {}
        for _, person in pairs(People.online) do list[#list + 1] = base(person, marks) end
        table.sort(list, function(a, b) return a.id < b.id end)
        return list
    end,
}

function Players.forget()
    details = {}
end

local function slow(person)
    local key = person.account ~= '' and person.account or People.id(person)
    local kept = details[key]
    if kept and GetGameTimer() - kept.at < SLOW and kept.online == (person.src ~= nil) then return kept end
    People.count(person)
    local playtime, sessions = People.playtime(person)
    local value = {
        at = GetGameTimer(), online = person.src ~= nil, playtime = playtime, vehicles = Cars.of(person), notes = History.notes(person),
        punishments = History.punishments(person), activity = History.activity(person, sessions),
    }
    details[key] = value
    return value
end

local function accounts(person)
    local list = {}
    if person.src then
        local id, seen = tostring(person.src), {}
        for i = 0, math.min(GetNumPlayerIdentifiers(id) or 0, 32) - 1 do
            local identifier = Identity.normal(GetPlayerIdentifier(id, i))
            local shown = identifier and Identity.masked(identifier)
            if shown and not seen[shown.kind .. shown.masked] then
                seen[shown.kind .. shown.masked] = true
                list[#list + 1] = shown
            end
        end
    elseif person.account ~= '' then
        list[1] = Identity.masked(person.account)
        if person.identity ~= person.account and Identity.kind(person.identity) then list[2] = Identity.masked(person.identity) end
    end
    return list
end

Panel.topics.player = {
    permission = 'players.view',
    every = 3,
    args = function(v) return Panel.whole(v) and v ~= 0 end,
    run = function(src, id)
        local person = People.find(id)
        if not person then return nil, 'This player is not known here.', 'gone' end
        local can = function(name) return Access.can(src, name) end
        local seesReports = can('reports.view')
        local reports = seesReports and Reports.of(person, src) or {}
        local value = base(person, seesReports and Reports.marks() or {})
        local kept = slow(person)
        value.warnings = person.warnings
        value.leftAt, value.stateId, value.firstSeen, value.playtime = person.leftAt, person.stateId, person.firstAt, kept.playtime
        value.health, value.armour, value.dead, value.place = 0, 0, false, ''
        value.spectating, value.canReturn = false, false
        value.groups = person.groups
        value.reports = reports
        value.identifiers = can('players.identifiers') and accounts(person) or {}
        value.vehicles = can('vehicles.use') and kept.vehicles or {}
        value.notes = can('players.notes') and kept.notes or {}
        value.punishments = can('players.warn') and kept.punishments or {}
        value.activity = can('logs.view') and kept.activity or {}
        value.inventory = { weight = 0, maxWeight = 0, slots = 0, items = {} }
        local target = person.src
        if target then
            local at, ped = Panel.point(target)
            if at then
                value.health, value.armour = Moves.health(target)
                value.dead = Moves.dead(target)
                if value.dead then value.health = 0 end
                value.at = { x = at.x, y = at.y, z = at.z }
                local car = GetVehiclePedIsIn(ped, false)
                if car and car ~= 0 and DoesEntityExist(car) then value.driving = Cars.described(car) end
            end
            local spec = Spectate.active[src]
            value.spectating = spec ~= nil and spec.target == target
            value.canReturn = Moves.back[target] ~= nil
            if can('inventory.view') then value.inventory = Inventory.read(target) end
        end
        return value
    end,
}

local function find(id)
    local person = People.find(id)
    if not person then return nil end
    return People.now(person)
end

Panel.calls['player.message'] = {
    permission = 'players.message',
    fields = { id = 'person', text = 'text' },
    limit = 150,
    run = function(src, args, access)
        local text = Panel.words(args.text, 2, 300)
        if not text then return nil, 'Write a longer message.' end
        local person = People.find(args.id)
        if not person then return nil, Panel.MISSING, 'gone' end
        if not person.src then return nil, ('%s has left the server. Nothing was sent.'):format(person.name), 'gone' end
        TriggerClientEvent('dev_admin:message', person.src, { kind = 'message', title = ('Message from %s'):format(playerName(src)), text = text })
        Panel.record(src, access, { kind = 'players', did = 'sent a message to', person = person, title = 'Sent a message', reason = text })
        return ('%s got your message.'):format(person.name)
    end,
}

Panel.calls['player.note'] = {
    permission = 'players.notes',
    fields = { id = 'person', text = 'text' },
    run = function(src, args, access)
        local text = Panel.words(args.text, 2, 500)
        if not text then return nil, 'Write a longer note.' end
        local person = People.find(args.id)
        if not person then return nil, Panel.MISSING, 'gone' end
        if not person.playerId then return nil, 'This player has not been written down yet. Try again in a moment.' end
        Database.insert('INSERT INTO dev_admin_notes (player_id, created_at, author_id, author_name, body) VALUES (?, ?, ?, ?, ?)', { person.playerId, nowMs(), playerIdentity(src), playerName(src), text })
        Panel.record(src, access, { kind = 'players', did = 'wrote a note about', person = person, title = 'Wrote a note', reason = text })
        return 'Note saved.'
    end,
}

local function showWarning(src)
    local next = Players.pending[src] and Players.pending[src][1]
    if next then TriggerClientEvent('dev_admin:warning', src, next.id, next.by, next.reason) end
end

Panel.calls['player.warn'] = {
    permission = 'players.warn',
    fields = { id = 'person', reason = 'text' },
    limit = 20,
    run = function(src, args, access)
        local reason = Panel.words(args.reason, 3, 250)
        if not reason then return nil, 'Write a reason of at least 3 letters.' end
        local person = find(args.id)
        if not person then return nil, Panel.MISSING, 'gone' end
        if person.account == '' then return nil, 'This player has no account ID, so a warning can\'t be kept.' end
        local problem = Panel.rankProblem(src, access, person)
        if problem then return nil, problem, 'denied' end
        local id = History.keep(person, 'warn', 'open', src, reason)
        local list = person.src and (Players.pending[person.src] or {})
        if list then
            Players.pending[person.src] = list
            list[#list + 1] = { id = id, by = playerName(src), reason = reason }
            if #list == 1 then showWarning(person.src) end
        end
        People.count(person)
        Panel.record(src, access, { kind = 'punishments', did = 'warned', person = person, title = 'Warned', reason = reason, channel = 'punishment_log', after = Panel.plural(person.warnings, 'warning') })
        return person.src and ('%s was warned.'):format(person.name) or ('%s was warned and sees it when they join again.'):format(person.name)
    end,
}

Guard.on('dev_admin:warned', { limit = 10, seconds = 10, types = { 'number' } }, function(src, id)
    local list = Players.pending[src]
    if not list or not list[1] or list[1].id ~= id then return end
    table.remove(list, 1)
    if #list == 0 then Players.pending[src] = nil end
    pcall(Database.update, "UPDATE dev_admin_punishments SET state = 'done' WHERE id = ? AND kind = 'warn'", { id })
    showWarning(src)
end)

function Players.remind(src)
    local person = People.online[src]
    if not person or person.account == '' or not People.ready then return end
    local list = {}
    for _, row in ipairs(Database.query("SELECT id, created_name, reason FROM dev_admin_punishments WHERE kind = 'warn' AND state = 'open' AND account = ? ORDER BY id LIMIT 5", { person.account })) do
        list[#list + 1] = { id = row.id, by = row.created_name, reason = row.reason }
    end
    if #list == 0 then return end
    Players.pending[src] = list
    showWarning(src)
end

AddEventHandler('ox:playerLoaded', function(player)
    local src = validSource(player)
    if not src then return end
    Wait(5000)
    if not Players.pending[src] then pcall(Players.remind, src) end
end)

Panel.calls['player.kick'] = {
    permission = 'players.kick',
    fields = { id = 'person', reason = 'text' },
    limit = 20,
    run = function(src, args, access)
        local reason = Panel.words(args.reason, 3, 250)
        if not reason then return nil, 'Write a reason of at least 3 letters.' end
        local person = People.find(args.id)
        if not person then return nil, Panel.MISSING, 'gone' end
        if not person.src then return nil, ('%s has already left the server.'):format(person.name), 'gone' end
        local problem = Panel.rankProblem(src, access, person)
        if problem then return nil, problem, 'denied' end
        local target = person.src
        if person.account ~= '' then History.keep(person, 'kick', 'done', src, reason) end
        Panel.record(src, access, { kind = 'punishments', did = 'kicked', person = person, title = 'Kicked', reason = reason, channel = 'punishment_log' })
        DropPlayer(tostring(target), ('You were kicked.\nReason: %s\nYou can join again.'):format((reason:gsub('[<>]', ''))))
        return ('%s was kicked.'):format(person.name)
    end,
}

function Players.ban(src, args)
    if type(args) ~= 'table' or not Panel.whole(args.id) or args.id == 0 then return Staff.call(src, 'player.ban', args) end
    local person = find(args.id)
    if not person then return false, Panel.MISSING, 'gone' end
    if person.src then
        args.id = person.src
        return Staff.call(src, 'player.ban', args)
    end
    if person.account == '' then return false, 'This player has no account ID that could be banned.', 'failed' end
    local given = { identifier = person.account, name = person.name }
    for key, value in pairs(args) do
        if key ~= 'id' then given[key] = value end
    end
    return Staff.call(src, 'ban.create', given)
end

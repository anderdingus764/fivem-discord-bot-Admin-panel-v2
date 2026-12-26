People = { online = {}, since = 0, ready = false }

local DAY = 86400000
local SAVE_EVERY = 300000
local gone, order = {}, {}

local function identifiersOf(src)
    local id, list = tostring(src), {}
    for i = 0, math.min(GetNumPlayerIdentifiers(id) or 0, 32) - 1 do
        local identifier = Identity.normal(GetPlayerIdentifier(id, i))
        if identifier then list[#list + 1] = identifier end
    end
    return list
end

local function groupInfo(name, grade)
    local group = GlobalState[('group.%s'):format(name)]
    local label, step = name, tostring(grade)
    if type(group) == 'table' then
        label = cleanText(group.label or name, 40)
        local entry = type(group.grades) == 'table' and (group.grades[grade] or group.grades[tostring(grade)])
        if type(entry) == 'table' then entry = entry.label end
        if entry then step = cleanText(entry, 40) end
    end
    return { name = label, grade = step }
end

function People.character(src)
    local person = People.online[src]
    if not person then return end
    local function ask(...)
        local args = table.pack(...)
        local ok, value = pcall(function() return exports.ox_core:CallPlayer(src, table.unpack(args, 1, args.n)) end)
        return ok and value or nil
    end
    local ok, player = false, nil
    if isStarted('ox_core') then ok, player = pcall(function() return exports.ox_core:GetPlayer(src) end) end
    if not ok or type(player) ~= 'table' or not player.charId then
        person.character, person.charId, person.group, person.groups = '', nil, '', {}
        return
    end
    person.charId = player.charId
    person.stateId = cleanText(player.stateId, 16)
    person.character = cleanText(ask('get', 'name') or ('%s %s'):format(ask('get', 'firstName') or '', ask('get', 'lastName') or ''), 64)
    person.groups = {}
    local active = ask('get', 'activeGroup')
    local groups = ask('getGroups')
    if type(groups) == 'table' then
        local names = {}
        for name in pairs(groups) do names[#names + 1] = name end
        table.sort(names, function(a, b)
            if (a == active) ~= (b == active) then return a == active end
            return a < b
        end)
        for i, name in ipairs(names) do person.groups[i] = groupInfo(name, groups[name]) end
    end
    person.group = person.groups[1] and person.groups[1].name or ''
end

function People.rank(src)
    local person = People.online[src]
    if not person then return end
    local ok, rank = Access.ask('getStaffRole', src)
    person.rank = ok and type(rank) == 'string' and rank or nil
end

function People.count(person)
    if not People.ready or person.account == '' then return end
    local row = Database.query("SELECT COUNT(*) AS n, COUNT(CASE WHEN created_at >= ? THEN 1 END) AS fresh FROM dev_admin_punishments WHERE kind = 'warn' AND account = ?", { nowMs() - 7 * DAY, person.account })[1]
    person.warnings, person.fresh = row.n, row.fresh
end

local function save(person, running)
    if person.account == '' or person.saving then return end
    person.saving = true
    local at = nowMs()
    local known = running and running[person.account]
    Database.query([[INSERT INTO dev_admin_players (account, identity, name, character_name, state_id, first_at, last_at, joins)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE identity = VALUES(identity), name = VALUES(name),
      character_name = CASE WHEN VALUES(character_name) = '' THEN character_name ELSE VALUES(character_name) END,
      state_id = CASE WHEN VALUES(state_id) = '' THEN state_id ELSE VALUES(state_id) END,
      last_at = VALUES(last_at), joins = joins + VALUES(joins)]],
        { person.account, person.identity, person.name, person.character, person.stateId, person.joinedAt, at, known and 0 or 1 })
    local row = Database.query('SELECT id, first_at, joins FROM dev_admin_players WHERE account = ?', { person.account })[1]
    person.playerId, person.firstAt = row.id, row.first_at
    person.isNew = row.joins <= 1 and People.since > 0 and row.first_at - People.since > 3 * DAY
    if known then
        person.sessionId, person.joinedAt = known.id, math.min(known.joined_at, person.joinedAt)
        known.used = true
    else
        person.sessionId = Database.insert('INSERT INTO dev_admin_sessions (player_id, joined_at, seen_at, left_at) VALUES (?, ?, ?, 0)', { row.id, person.joinedAt, at })
    end
    if person.leftAt then
        Database.update('UPDATE dev_admin_sessions SET seen_at = ?, left_at = ? WHERE id = ?', { person.leftAt, person.leftAt, person.sessionId })
    end
    person.saving = nil
    People.count(person)
end

function People.enter(src, running)
    if People.online[src] or not GetPlayerName(tostring(src)) then return end
    local person = {
        src = src, was = src, name = playerName(src), account = Identity.account(identifiersOf(src)) or '', identity = playerIdentity(src),
        character = '', stateId = '', group = '', groups = {}, warnings = 0, fresh = 0, isNew = false,
        joinedAt = nowMs() - math.max(0, math.floor(tonumber(GetPlayerTimeOnline(tostring(src))) or 0)) * 1000,
    }
    person.firstAt = person.joinedAt
    People.online[src] = person
    People.character(src)
    People.rank(src)
    if not People.ready then return end
    local ok, problem = pcall(save, person, running)
    if not ok then
        person.saving = nil
        Log.warn(('A player could not be written down: %s'):format(problem))
    end
end

function People.leave(src)
    local person = People.online[src]
    if not person then return nil end
    People.online[src] = nil
    person.src, person.leftAt = nil, nowMs()
    gone[src] = person
    order[#order + 1] = src
    if #order > 400 then gone[table.remove(order, 1)] = nil end
    if person.sessionId then
        CreateThread(function()
            pcall(function()
                Database.update('UPDATE dev_admin_sessions SET seen_at = ?, left_at = ? WHERE id = ?', { person.leftAt, person.leftAt, person.sessionId })
                Database.update('UPDATE dev_admin_players SET last_at = ? WHERE id = ?', { person.leftAt, person.playerId })
            end)
        end)
    end
    return person
end

function People.id(person)
    return person.src or person.was or -person.playerId
end

local function stored(row)
    return {
        playerId = row.id, account = row.account, identity = row.identity, name = row.name, character = row.character_name, stateId = row.state_id,
        group = '', groups = {}, warnings = 0, fresh = 0, isNew = false, firstAt = row.first_at, joinedAt = row.last_at, leftAt = row.last_at,
    }
end

function People.find(id)
    if id > 0 then return People.online[id] or gone[id] end
    for _, person in pairs(People.online) do
        if person.playerId == -id then return person end
    end
    if not Database.ready then return nil end
    local row = Database.query('SELECT * FROM dev_admin_players WHERE id = ?', { -id })[1]
    return row and stored(row) or nil
end

function People.now(person)
    if person.src or person.account == '' then return person end
    for _, other in pairs(People.online) do
        if other.account == person.account then return other end
    end
    return person
end

local function counts(accounts)
    local found = {}
    if #accounts == 0 then return found end
    local rows = Database.query(([[SELECT account, COUNT(CASE WHEN kind = 'warn' THEN 1 END) AS warns, COUNT(CASE WHEN kind = 'ban' THEN 1 END) AS bans
      FROM dev_admin_punishments WHERE account IN (%s) GROUP BY account]]):format(Database.marks(#accounts)), accounts)
    for _, row in ipairs(rows) do found[row.account] = row end
    return found
end

function People.search(text)
    local here = {}
    for _, person in pairs(People.online) do here[person.account] = true end
    local wanted = cleanText(text, 60):lower()
    local rows = Database.query([[SELECT id, account, name, character_name, last_at FROM dev_admin_players
      WHERE (? = '' OR INSTR(LOWER(CONCAT(name, ' ', character_name, ' ', state_id)), ?) > 0) ORDER BY last_at DESC LIMIT 200]], { wanted, wanted })
    local accounts, list = {}, {}
    for i, row in ipairs(rows) do accounts[i] = row.account end
    local known = counts(accounts)
    for _, row in ipairs(rows) do
        if not here[row.account] and #list < 150 then
            local n = known[row.account]
            list[#list + 1] = { id = -row.id, name = row.name, character = row.character_name, lastSeen = row.last_at, warnings = n and n.warns or 0, bans = n and n.bans or 0 }
        end
    end
    return list
end

function People.links(targets)
    local found, params, seen = {}, {}, {}
    for _, id in ipairs(targets) do
        if id ~= '' and not seen[id] then
            seen[id] = true
            params[#params + 1] = id
        end
    end
    if #params == 0 or not People.ready then return found end
    local marks = Database.marks(#params)
    local twice = {}
    for i, id in ipairs(params) do twice[i], twice[#params + i] = id, id end
    local here = {}
    for src, person in pairs(People.online) do
        if person.playerId then here[person.playerId] = src end
    end
    for _, row in ipairs(Database.query(('SELECT id, account, identity FROM dev_admin_players WHERE account IN (%s) OR identity IN (%s) ORDER BY last_at'):format(marks, marks), twice)) do
        found[row.identity] = here[row.id] or -row.id
        found[row.account] = here[row.id] or -row.id
    end
    return found
end

function People.playtime(person)
    if not person.playerId then return nowMs() - person.joinedAt end
    local rows = Database.query('SELECT id, joined_at, seen_at, left_at FROM dev_admin_sessions WHERE player_id = ? ORDER BY id DESC LIMIT 2000', { person.playerId })
    local total = 0
    for _, row in ipairs(rows) do
        local last = row.left_at > 0 and row.left_at or (person.src and row.id == person.sessionId and nowMs()) or row.seen_at
        total = total + math.max(0, last - row.joined_at)
    end
    return total, rows
end

function People.total()
    local n = 0
    for _ in pairs(People.online) do n = n + 1 end
    return n
end

function People.fill()
    for _, id in ipairs(GetPlayers()) do
        local src = validSource(id)
        if src then People.enter(src) end
    end
end

function People.start()
    if People.ready then return end
    local first = Database.query('SELECT MIN(first_at) AS at FROM dev_admin_players')[1]
    People.since = first and first.at or nowMs()
    local at, running = nowMs(), {}
    local open = Database.query([[SELECT s.id, s.player_id, s.joined_at, s.seen_at, p.account FROM dev_admin_sessions s
      JOIN dev_admin_players p ON p.id = s.player_id WHERE s.left_at = 0 ORDER BY s.id]])
    for _, row in ipairs(open) do
        if at - row.seen_at < 2 * SAVE_EVERY then running[row.account] = row end
    end
    People.ready = true
    for _, id in ipairs(GetPlayers()) do
        local src = validSource(id)
        local person = src and People.online[src]
        if person and not person.playerId then
            local ok, problem = pcall(save, person, running)
            if not ok then
                person.saving = nil
                Log.warn(('A player could not be written down: %s'):format(problem))
            end
        elseif src then
            People.enter(src, running)
        end
    end
    for _, row in ipairs(open) do
        if not row.used then Database.update('UPDATE dev_admin_sessions SET left_at = seen_at WHERE id = ? AND left_at = 0', { row.id }) end
    end
end

local function keepAlive()
    local sessions, players = { nowMs() }, { nowMs() }
    for _, person in pairs(People.online) do
        if person.sessionId then
            sessions[#sessions + 1] = person.sessionId
            players[#players + 1] = person.playerId
        end
    end
    if #sessions == 1 then return end
    local marks = Database.marks(#sessions - 1)
    Database.update(('UPDATE dev_admin_sessions SET seen_at = ? WHERE id IN (%s)'):format(marks), sessions)
    Database.update(('UPDATE dev_admin_players SET last_at = ? WHERE id IN (%s)'):format(marks), players)
end

CreateThread(function()
    while true do
        Wait(SAVE_EVERY)
        if People.ready and next(People.online) then pcall(keepAlive) end
    end
end)

AddEventHandler('playerJoining', function()
    local src = validSource(source)
    if src then People.enter(src) end
    Live.touch('players')
end)

AddEventHandler('ox:playerLoaded', function(player)
    local src = validSource(player)
    if not src then return end
    People.enter(src)
    People.character(src)
    People.rank(src)
    local person = People.online[src]
    if person and person.playerId and person.character ~= '' then
        pcall(Database.update, 'UPDATE dev_admin_players SET character_name = ?, state_id = ? WHERE id = ?', { person.character, person.stateId, person.playerId })
    end
    Live.touch('players')
end)

local function refresh(player)
    local src = validSource(player)
    if src and People.online[src] then
        People.character(src)
        Live.touch('players')
    end
end
AddEventHandler('ox:playerLogout', function(player)
    local person = People.online[validSource(player) or 0]
    if person then person.character, person.charId, person.group, person.groups = '', nil, '', {} end
end)
AddEventHandler('ox:setGroup', refresh)
AddEventHandler('ox:setActiveGroup', refresh)

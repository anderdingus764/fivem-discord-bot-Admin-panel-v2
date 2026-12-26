History = {}

local DAY = 86400000
local EXPORT_ROWS = 20000

local PLAIN = {
    ['Permanent ban'] = 'permanently banned',
    ['Temporary ban'] = 'banned',
    ['Unban'] = 'lifted the ban of',
    ['Connection approved'] = 'approved the connection of',
    ['Connection denied'] = 'denied the connection of',
    ['Always allowed'] = 'always allows',
    ['Account unlinked'] = 'unlinked the account of',
    ['Exception added'] = 'added the exception',
    ['Exception ended'] = 'ended the exception',
    ['Checked the IP addresses'] = 'checked the IP addresses',
    ['Forged game event'] = 'sent a forged game event',
    ['Joined with the emergency pass'] = 'joined with the emergency pass',
}
local TRIED = {
    ['duty.set'] = 'change duty', ['player.live'] = 'move or help', ['player.message'] = 'message', ['player.warn'] = 'warn', ['player.kick'] = 'kick',
    ['player.ban'] = 'ban', ['ban.create'] = 'ban', ['ban.lift'] = 'lift the ban of', ['punishment.lift'] = 'lift the ban of', ['player.note'] = 'write a note about',
    ['inventory.give'] = 'give an item to', ['inventory.take'] = 'take an item from', ['inventory.clear'] = 'clear the inventory of',
    ['report.claim'] = 'claim', ['report.reply'] = 'answer', ['report.resolve'] = 'resolve', ['report.reopen'] = 'reopen',
    ['car.spawn'] = 'spawn a vehicle', ['car.do'] = 'change a vehicle', ['world.time'] = 'set the time', ['world.weather'] = 'set the weather',
    ['world.announce'] = 'announce something', ['world.cleanup'] = 'clean up an area', ['resource.do'] = 'control a resource', ['logs.export'] = 'export the log',
    ['tool.set'] = 'use a staff tool', ['tool.speed'] = 'change the noclip speed', ['spectate.step'] = 'spectate',
}
local TONES = {
    { '^permanently banned', 'bad' }, { '^banned', 'bad' }, { '^kicked', 'bad' }, { '^cleared the inventory', 'bad' }, { '^sent a forged', 'bad' },
    { '^warned', 'warn' }, { '^froze', 'warn' }, { '^took ', 'warn' }, { '^stopped', 'warn' }, { '^denied', 'warn' },
    { '^resolved', 'ok' }, { '^lifted', 'ok' }, { '^approved', 'ok' },
}
local KINDS = { all = true, players = true, punishments = true, items = true, reports = true, server = true, refused = true }

local function phrase(row)
    local tried = row.action:match('^Tried: ([%w%.]+)$')
    if tried then return ('tried to %s'):format(TRIED[tried] or tried) end
    if row.action:match('^Ban B%d+ ran out$') then return 'ended the ban of' end
    local setting = row.action:match('^Setting: (.+)$')
    if setting then return ('changed the setting "%s"'):format(setting) end
    return PLAIN[row.action] or row.action
end

local function tone(action)
    for _, entry in ipairs(TONES) do
        if action:match(entry[1]) then return entry[2] end
    end
    return 'plain'
end

local function optional(text)
    return text ~= nil and text ~= '' and text or nil
end

function History.entries(rows)
    local targets, list = {}, {}
    for i, row in ipairs(rows) do targets[i] = row.target_id end
    local links = People.links(targets)
    for i, row in ipairs(rows) do
        local action = phrase(row)
        list[i] = {
            id = row.id, at = row.created_at, by = row.actor_name, action = action, target = optional(row.target_name), targetId = links[row.target_id],
            reason = optional(row.reason), tone = row.result == 'done' and tone(action) or 'plain', rank = Panel.level(row.actor_rank) > 0 and row.actor_rank or nil,
            result = row.result == 'done' and 'done' or row.result == 'refused' and 'refused' or 'failed',
            before = optional(row.before_value), after = optional(row.after_value),
        }
    end
    return list
end

local function filterOf(text)
    if type(text) ~= 'string' or #text > 1000 then return nil end
    local ok, raw = pcall(json.decode, text)
    if not ok or type(raw) ~= 'table' then return nil end
    if not KINDS[raw.kind] or type(raw.text) ~= 'string' or type(raw.by) ~= 'string' or not Panel.whole(raw.days) or not Panel.whole(raw.rows) then return nil end
    if raw.days < 0 or raw.days > 3650 or raw.rows < 1 or raw.rows > 5000 then return nil end
    return { kind = raw.kind, text = cleanText(raw.text, 100):lower(), by = cleanText(raw.by, 64), since = raw.days > 0 and nowMs() - raw.days * DAY or 0, rows = raw.rows }
end

local function search(filter, below, limit)
    local kind = (filter.kind ~= 'all' and filter.kind ~= 'refused') and filter.kind or ''
    return Database.query([[SELECT id, created_at, actor_name, actor_rank, target_id, target_name, action, result, reason, before_value, after_value
      FROM dev_admin_actions WHERE id < ? AND created_at >= ? AND (? = '' OR actor_name = ?)
      AND (? = '' OR kind = ? OR (? = 'punishments' AND kind = '' AND result = 'done')) AND (? = 0 OR result <> 'done')
      AND (? = '' OR INSTR(LOWER(CONCAT(actor_name, ' ', action, ' ', target_name, ' ', reason)), ?) > 0)
      ORDER BY id DESC LIMIT ?]], {
        below, filter.since, filter.by, filter.by, kind, kind, kind, filter.kind == 'refused' and 1 or 0, filter.text, filter.text, limit,
    })
end

local TOP = 4503599627370496
local names = { at = -math.huge, list = {} }

local function people()
    if GetGameTimer() - names.at > 60000 then
        names.at, names.list = GetGameTimer(), {}
        for i, row in ipairs(Database.query("SELECT DISTINCT actor_name FROM dev_admin_actions WHERE actor_rank <> '' ORDER BY actor_name LIMIT 200")) do names.list[i] = row.actor_name end
    end
    return names.list
end

Panel.topics.logs = {
    permission = 'logs.view',
    every = 10,
    args = function(v) return filterOf(v) ~= nil end,
    run = function(_, text)
        local filter = filterOf(text)
        local rows = search(filter, TOP, filter.rows + 1)
        local more = #rows > filter.rows
        if more then rows[#rows] = nil end
        return { rows = History.entries(rows), more = more, people = people() }
    end,
}

local function cell(value)
    local text = tostring(value or '')
    if text:match('^[=+%-@\t\r]') then text = "'" .. text end
    return ('"%s"'):format(text:gsub('"', '""'))
end

local function stamp(ms)
    local date, clock = dateText(ms):match('^(.-), (%d%d:%d%d) UTC$')
    return date, clock
end

local exported = 0

Panel.calls['logs.export'] = {
    permission = 'logs.export',
    fields = { filter = 'text' },
    limit = 3,
    run = function(src, args, access)
        local filter = filterOf(args.filter)
        if not filter then return nil, 'This filter was not valid.' end
        local lines = { 'Entry,Date,Time (UTC),Staff,Rank,Did,Target,Result,Reason,Before,After' }
        local below, total = TOP, 0
        while total < EXPORT_ROWS do
            local rows = search(filter, below, 1000)
            for _, row in ipairs(rows) do
                local date, clock = stamp(row.created_at)
                local cells = { row.id, date, clock, row.actor_name, row.actor_rank, phrase(row), row.target_name, row.result, row.reason, row.before_value, row.after_value }
                for i = 1, 11 do cells[i] = cell(cells[i]) end
                lines[#lines + 1] = table.concat(cells, ',', 1, 11)
                below = row.id
            end
            total = total + #rows
            if #rows < 1000 then break end
            Wait(0)
        end
        if total == 0 then return nil, 'There is nothing to export.' end
        local amount = ('%d %s'):format(total, total == 1 and 'entry' or 'entries')
        exported = exported + 1
        local file = ('exports/log-%d-%d.csv'):format(os.time(), exported)
        local text = '\239\187\191' .. table.concat(lines, '\r\n') .. '\r\n'
        if not SaveResourceFile(RESOURCE, file, text, #text) then
            return nil, 'The file could not be written. Check that the folder dev_admin/exports exists on the server.'
        end
        Panel.record(src, access, { kind = 'server', did = 'exported', target = 'the log', title = 'Exported the log', after = ('%s, %s'):format(file, amount), level = 'warn' })
        return ('%s is ready with %s.'):format(file, amount)
    end,
}

local SKIP = { '^warned', '^kicked', '^banned', '^permanently banned', '^lifted the ban', '^wrote a note', '^claimed', '^resolved', '^reopened', '^ended the ban' }

local function skipped(action)
    for _, pattern in ipairs(SKIP) do
        if action:match(pattern) then return true end
    end
    return false
end

function History.activity(person, sessions)
    local list = {}
    local function add(at, kind, text, detail)
        list[#list + 1] = { id = #list + 1, at = at, kind = kind, text = text, detail = detail }
    end
    for i, row in ipairs(sessions or {}) do
        if i > 15 then break end
        add(row.joined_at, 'session', 'Joined the server')
        if row.left_at > 0 then add(row.left_at, 'session', 'Left the server', ('After %s'):format(Panel.span(row.left_at - row.joined_at))) end
    end
    if person.account ~= '' then
        for _, row in ipairs(Database.query([[SELECT created_at, actor_name, action, target_name, reason FROM dev_admin_actions
          WHERE target_id IN (?, ?) AND result = 'done' ORDER BY id DESC LIMIT 60]], { person.account, person.identity })) do
            local action = phrase(row)
            if not skipped(action) then
                local text
                if action == 'sent a message to' then text = ('%s sent them a message'):format(row.actor_name)
                elseif action == 'cleared the inventory of' then text = ('%s cleared their inventory'):format(row.actor_name)
                elseif action:match(' to$') or action:match(' from$') then text = ('%s %s them'):format(row.actor_name, action)
                elseif action:match(' of$') then text = ('%s %s them'):format(row.actor_name, action)
                else text = ('%s %s them'):format(row.actor_name, action) end
                add(row.created_at, 'staff', text, optional(row.reason))
            end
        end
    end
    return Panel.sorted(list, 'at', true)
end

local STATES = { new = 'active', active = 'active', ended = 'ended', revoked = 'revoked' }

local function punishment(row)
    return {
        id = row.id, at = row.created_at, kind = row.kind, by = row.created_name, reason = row.reason, ['until'] = row.expires_at > 0 and row.expires_at or nil,
        state = row.kind == 'ban' and (STATES[row.state] or 'ended') or 'done',
        source = row.source ~= 'panel' and row.source or nil, protect = row.kind == 'ban' and row.protect == 1 or nil,
    }
end

function History.punishments(person)
    local list = {}
    if person.account == '' then return list end
    for i, row in ipairs(Database.query('SELECT * FROM dev_admin_punishments WHERE account = ? ORDER BY id DESC LIMIT 60', { person.account })) do list[i] = punishment(row) end
    return list
end

function History.notes(person)
    local list = {}
    if not person.playerId then return list end
    for i, row in ipairs(Database.query('SELECT id, created_at, author_name, body FROM dev_admin_notes WHERE player_id = ? ORDER BY id DESC LIMIT 60', { person.playerId })) do
        list[i] = { id = row.id, at = row.created_at, by = row.author_name, text = row.body }
    end
    return list
end

Panel.topics.punishments = {
    permission = { 'players.warn', 'players.unban' },
    every = 10,
    args = function(v) return type(v) == 'string' and #v <= 200 end,
    run = function(_, text)
        local wanted = cleanText(text, 60):lower()
        local rows = Database.query([[SELECT * FROM dev_admin_punishments
          WHERE (? = '' OR INSTR(LOWER(CONCAT(name, ' ', created_name, ' ', reason)), ?) > 0) ORDER BY id DESC LIMIT 300]], { wanted, wanted })
        local accounts, list = {}, {}
        for i, row in ipairs(rows) do accounts[i] = row.account end
        local links = People.links(accounts)
        for i, row in ipairs(rows) do
            local entry = punishment(row)
            local id = links[row.account]
            entry.player = { id = id or 0, name = row.name, online = id ~= nil and id > 0 }
            if row.state == 'revoked' then entry.lifted = { by = row.ended_name, at = row.ended_at, reason = row.ended_reason } end
            list[i] = entry
        end
        return list
    end,
}

Panel.topics.people = {
    permission = { 'players.warn', 'players.unban' },
    every = 15,
    args = function(v) return type(v) == 'string' and #v <= 200 end,
    run = function(_, text) return People.search(text) end,
}

function History.keep(person, kind, state, src, reason)
    return Database.insert([[INSERT INTO dev_admin_punishments
      (kind, state, account, name, reason, source, external_id, protect, created_at, created_by, created_name, expires_at, ended_at, ended_by, ended_name, ended_reason)
      VALUES (?, ?, ?, ?, ?, 'panel', '', 0, ?, ?, ?, 0, 0, '', '', '')]], { kind, state, person.account, person.name, reason, nowMs(), playerIdentity(src), playerName(src) })
end

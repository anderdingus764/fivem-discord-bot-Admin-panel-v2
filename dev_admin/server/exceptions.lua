Exceptions = { list = {} }

Exceptions.kinds = {
    vpn = 'VPN exception',
    household = 'Trusted household',
    always = 'Always allowed',
    once = 'Approved once',
    wrong_match = 'Wrong match',
}

local byPlayer = {}

local function add(row, players)
    local exception = {
        id = row.id, kind = row.kind, label = row.label, reason = row.reason, ban = row.ban_id, attempt = row.attempt_id,
        createdAt = row.created_at, createdName = row.created_name, expiresAt = row.expires_at > 0 and row.expires_at or nil, players = players,
    }
    Exceptions.list[exception.id] = exception
    for _, player in ipairs(players) do
        byPlayer[player.identifier] = byPlayer[player.identifier] or {}
        byPlayer[player.identifier][exception.id] = exception
    end
    return exception
end

local function forget(exception)
    Exceptions.list[exception.id] = nil
    for _, player in ipairs(exception.players) do
        local list = byPlayer[player.identifier]
        if list then
            list[exception.id] = nil
            if next(list) == nil then byPlayer[player.identifier] = nil end
        end
    end
end

local function changed()
    Bans.version = Bans.version + 1
    TriggerEvent('dev_admin:changed', 'protection.exceptions')
end

local function live(exception)
    return not exception.expiresAt or exception.expiresAt > nowMs()
end

function Exceptions.load()
    local rows = Database.query([[SELECT id, kind, label, reason, ban_id, attempt_id, created_at, created_name, expires_at
      FROM dev_admin_exceptions WHERE ended_at = 0]])
    local players = Database.query([[SELECT p.exception_id, p.identifier, p.name FROM dev_admin_exception_players p
      INNER JOIN dev_admin_exceptions e ON e.id = p.exception_id WHERE e.ended_at = 0]])
    local of = {}
    for _, row in ipairs(players) do
        of[row.exception_id] = of[row.exception_id] or {}
        table.insert(of[row.exception_id], { identifier = row.identifier, name = row.name })
    end
    Exceptions.list, byPlayer = {}, {}
    for _, row in ipairs(rows) do
        if of[row.id] then add(row, of[row.id]) end
    end
end

function Exceptions.of(identifiers)
    local answer = { wrong = {} }
    for _, identifier in ipairs(identifiers) do
        for _, exception in pairs(byPlayer[identifier] or {}) do
            if live(exception) then
                if exception.kind == 'wrong_match' then answer.wrong[exception.ban] = true
                elseif exception.kind == 'vpn' then answer.vpn = true
                elseif exception.kind == 'household' then answer.network = true
                else answer.vpn, answer.network, answer.past = true, true, true end
            end
        end
    end
    return answer
end

function Exceptions.create(entry)
    local at = nowMs()
    local row = {
        kind = entry.kind, label = cleanText(entry.label, 64), reason = cleanText(entry.reason, 500), ban_id = entry.ban or 0,
        attempt_id = entry.attempt or 0, created_at = at, created_name = cleanText(entry.by.name, 64), expires_at = entry.expiresAt or 0,
    }
    row.id = Database.insert([[INSERT INTO dev_admin_exceptions
      (kind, label, reason, ban_id, attempt_id, created_at, created_by, created_name, expires_at, ended_at, ended_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '')]],
        { row.kind, row.label, row.reason, row.ban_id, row.attempt_id, at, entry.by.id, row.created_name, row.expires_at })
    local players = {}
    for i, player in ipairs(entry.players) do players[i] = { row.id, player.identifier, cleanText(player.name, 64) } end
    Database.insertRows('INSERT INTO dev_admin_exception_players (exception_id, identifier, name)', players)
    local exception = add(row, entry.players)
    changed()
    return exception
end

function Exceptions.finish(exception, name)
    Database.update('UPDATE dev_admin_exceptions SET ended_at = ?, ended_name = ? WHERE id = ? AND ended_at = 0', { nowMs(), cleanText(name, 64), exception.id })
    forget(exception)
    changed()
end

function Exceptions.sweep()
    local over = {}
    for _, exception in pairs(Exceptions.list) do
        if not live(exception) then over[#over + 1] = exception end
    end
    for _, exception in ipairs(over) do Exceptions.finish(exception, 'dev_admin') end
end

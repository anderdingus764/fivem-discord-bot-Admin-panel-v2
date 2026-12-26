Bans = { loaded = false, list = {}, version = 0 }

local byId, byToken, byIp, byRange = {}, {}, {}, {}
local INDEX = { token = byToken, ip = byIp, range = byRange }

local function changed()
    Bans.version = Bans.version + 1
    TriggerEvent('dev_admin:changed', 'protection.bans')
end

local function put(index, value, ban, entry)
    local hits = index[value]
    if not hits then
        hits = {}
        index[value] = hits
    end
    hits[ban.id] = entry
end

local function drop(index, value, ban)
    local hits = index[value]
    if not hits then return end
    hits[ban.id] = nil
    if next(hits) == nil then index[value] = nil end
end

local function addIdentifier(ban, identifier, strength, attempt)
    local entry = { strength = strength, attempt = attempt }
    ban.identifiers[identifier] = entry
    put(byId, identifier, ban, entry)
end

local function addSignal(ban, kind, value, attempt, seenAt)
    if not INDEX[kind] then return end
    local entry = { attempt = attempt, at = seenAt }
    ban.signals[kind][value] = entry
    put(INDEX[kind], value, ban, entry)
end

local function removeIdentifier(ban, identifier)
    ban.identifiers[identifier] = nil
    drop(byId, identifier, ban)
end

local function removeSignal(ban, kind, value)
    ban.signals[kind][value] = nil
    drop(INDEX[kind], value, ban)
end

local function forget(ban)
    for identifier in pairs(ban.identifiers) do drop(byId, identifier, ban) end
    for kind, values in pairs(ban.signals) do
        for value in pairs(values) do drop(INDEX[kind], value, ban) end
    end
    Bans.list[ban.id] = nil
end

local function fromRow(row)
    return {
        id = row.id,
        account = row.account,
        name = row.name,
        reason = row.reason,
        source = row.source,
        externalId = row.external_id,
        protect = row.protect == 1,
        createdAt = row.created_at,
        createdName = row.created_name,
        expiresAt = row.expires_at > 0 and row.expires_at or nil,
        identifiers = {},
        signals = { token = {}, ip = {}, range = {} },
    }
end

function Bans.load()
    local rows = Database.query([[SELECT id, account, name, reason, source, external_id, protect, created_at, created_name, expires_at
      FROM dev_admin_punishments WHERE kind = 'ban' AND state = 'active']])
    local identifiers = Database.query([[SELECT i.ban_id, i.identifier, i.strength, i.attempt_id FROM dev_admin_ban_identifiers i
      INNER JOIN dev_admin_punishments p ON p.id = i.ban_id WHERE p.kind = 'ban' AND p.state = 'active']])
    local signals = Database.query([[SELECT s.ban_id, s.kind, s.value, s.attempt_id, s.seen_at FROM dev_admin_ban_signals s
      INNER JOIN dev_admin_punishments p ON p.id = s.ban_id WHERE p.kind = 'ban' AND p.state = 'active']])
    for _, ban in pairs(Bans.list) do forget(ban) end
    for _, row in ipairs(rows) do Bans.list[row.id] = fromRow(row) end
    for _, row in ipairs(identifiers) do
        local ban = Bans.list[row.ban_id]
        if ban then addIdentifier(ban, row.identifier, row.strength, row.attempt_id) end
    end
    for _, row in ipairs(signals) do
        local ban = Bans.list[row.ban_id]
        if ban then addSignal(ban, row.kind, row.value, row.attempt_id, row.seen_at) end
    end
    Bans.loaded = true
    changed()
end

function Bans.live(ban)
    return ban ~= nil and (not ban.expiresAt or ban.expiresAt > nowMs())
end

function Bans.get(id)
    local ban = Bans.list[id]
    return Bans.live(ban) and ban or nil
end

function Bans.count()
    local n = 0
    for _, ban in pairs(Bans.list) do
        if Bans.live(ban) then n = n + 1 end
    end
    return n
end

function Bans.direct(identifiers)
    local best, via
    for _, identifier in ipairs(identifiers) do
        for id, entry in pairs(byId[identifier] or {}) do
            local ban = Bans.list[id]
            if entry.strength == 'direct' and Bans.live(ban) then
                local longer = not best or (best.expiresAt and (not ban.expiresAt or ban.expiresAt > best.expiresAt))
                if longer then best, via = ban, identifier end
            end
        end
    end
    return best, via
end

function Bans.matches(person, history)
    local found = {}
    local function of(id)
        local ban = Bans.list[id]
        if not Bans.live(ban) then return nil end
        if not found[id] then found[id] = { ban = ban, tokens = {}, oldTokens = 0 } end
        return found[id]
    end
    local current = {}
    for _, hash in ipairs(person.tokens) do
        current[hash] = true
        for id in pairs(byToken[hash] or {}) do
            local m = of(id)
            if m then m.tokens[#m.tokens + 1] = hash end
        end
    end
    for id, entry in pairs(person.ip and byIp[person.ip] or {}) do
        local m = of(id)
        if m then m.ipAt = entry.at end
    end
    for id in pairs(person.range and byRange[person.range] or {}) do
        local m = of(id)
        if m then m.range = true end
    end
    for _, identifier in ipairs(person.identifiers) do
        for id, entry in pairs(byId[identifier] or {}) do
            local m = entry.strength == 'past' and of(id)
            if m then m.past = true end
        end
    end
    if history then
        for _, identifier in ipairs(history.identifiers) do
            for id in pairs(byId[identifier] or {}) do
                local m = of(id)
                if m then m.past = true end
            end
        end
        for _, hash in ipairs(history.tokens) do
            if not current[hash] then
                for id in pairs(byToken[hash] or {}) do
                    local m = of(id)
                    if m then m.oldTokens = m.oldTokens + 1 end
                end
            end
        end
    end
    local list = {}
    for _, m in pairs(found) do list[#list + 1] = m end
    table.sort(list, function(a, b)
        if #a.tokens ~= #b.tokens then return #a.tokens > #b.tokens end
        return a.ban.id < b.ban.id
    end)
    return list
end

function Bans.accounts(ban)
    local list = {}
    for identifier in pairs(ban.identifiers) do list[#list + 1] = identifier end
    return list
end

function Bans.linked(ban)
    local attempts, n = {}, 0
    for _, entry in pairs(ban.identifiers) do
        if entry.attempt > 0 and not attempts[entry.attempt] then
            attempts[entry.attempt] = true
            n = n + 1
        end
    end
    return n
end

local function kickOnline(ban)
    for _, src in ipairs(Identity.online(Bans.accounts(ban))) do
        local person = Identity.collect(src)
        if Bans.direct(person.identifiers) then DropPlayer(tostring(src), Messages.ban(ban)) end
    end
end

function Bans.create(entry)
    local at = nowMs()
    local account = Identity.account(entry.identifiers) or ''
    local id = Database.insert([[INSERT INTO dev_admin_punishments
      (kind, state, account, name, reason, source, external_id, protect, created_at, created_by, created_name, expires_at, ended_at, ended_by, ended_name, ended_reason)
      VALUES ('ban', 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', '')]], {
        account, cleanText(entry.name, 64), cleanText(entry.reason, 500), entry.source, entry.externalId or '', entry.protect and 1 or 0,
        at, entry.by.id, cleanText(entry.by.name, 64), entry.expiresAt or 0,
    })

    local ban = {
        id = id, account = account, name = cleanText(entry.name, 64), reason = cleanText(entry.reason, 500), source = entry.source,
        externalId = entry.externalId or '', protect = entry.protect == true, createdAt = at, createdName = cleanText(entry.by.name, 64),
        expiresAt = entry.expiresAt, identifiers = {}, signals = { token = {}, ip = {}, range = {} },
    }
    local identifiers, signals, known = {}, {}, {}
    local function identifier(value, strength)
        if known[value] then return end
        known[value] = true
        identifiers[#identifiers + 1] = { id, value, strength, 0, at }
    end
    local function signal(kind, value, seenAt)
        if not value or known[kind .. value] then return end
        known[kind .. value] = true
        signals[#signals + 1] = { id, kind, value, 0, seenAt }
    end
    for _, value in ipairs(entry.identifiers) do identifier(value, 'direct') end
    if ban.protect then
        for _, hash in ipairs(entry.tokens or {}) do signal('token', hash, at) end
        signal('ip', entry.ip, at)
        signal('range', entry.range, at)
    end
    if account ~= '' then
        for _, row in ipairs(Database.query('SELECT kind, value, last_at FROM dev_admin_seen WHERE account = ?', { account })) do
            if row.kind == 'id' then identifier(row.value, 'past')
            elseif ban.protect and INDEX[row.kind] then signal(row.kind, row.value, row.last_at) end
        end
    end
    Database.insertRows('INSERT INTO dev_admin_ban_identifiers (ban_id, identifier, strength, attempt_id, added_at)', identifiers)
    Database.insertRows('INSERT INTO dev_admin_ban_signals (ban_id, kind, value, attempt_id, seen_at)', signals)
    Database.update("UPDATE dev_admin_punishments SET state = 'active' WHERE id = ?", { id })

    Bans.list[id] = ban
    for _, row in ipairs(identifiers) do addIdentifier(ban, row[2], row[3], 0) end
    for _, row in ipairs(signals) do addSignal(ban, row[2], row[3], 0, row[5]) end
    changed()
    kickOnline(ban)
    return ban
end

local function release(id)
    Database.query('DELETE FROM dev_admin_ban_signals WHERE ban_id = ?', { id })
    Database.query('DELETE FROM dev_admin_ban_identifiers WHERE ban_id = ? AND attempt_id > 0', { id })
    Database.update("UPDATE dev_admin_attempts SET state = 'closed' WHERE ban_id = ? AND state IN ('open', 'denied')", { id })
end

function Bans.finish(ban, state, by, reason)
    Database.update("UPDATE dev_admin_punishments SET state = ?, ended_at = ?, ended_by = ?, ended_name = ?, ended_reason = ? WHERE id = ? AND state = 'active'",
        { state, nowMs(), by.id, cleanText(by.name, 64), cleanText(reason, 500), ban.id })
    forget(ban)
    Attempts.banEnded(ban.id)
    changed()
    local ok, problem = pcall(release, ban.id)
    if not ok then Log.warn(('Linked accounts of an ended ban are cleaned up later: %s'):format(problem)) end
end

function Bans.sweep()
    local over = {}
    for _, ban in pairs(Bans.list) do
        if not Bans.live(ban) then over[#over + 1] = ban end
    end
    for _, ban in ipairs(over) do
        Bans.finish(ban, 'ended', { id = 'system', name = 'dev_admin' }, 'The ban ran out.')
        Database.record({ actor = { id = 'system', name = 'dev_admin' }, target = { id = ban.account, name = ban.name }, action = ('Ban B%d ran out'):format(ban.id) })
    end
end

function Bans.cleanUp()
    Database.query("DELETE FROM dev_admin_ban_signals WHERE ban_id IN (SELECT id FROM dev_admin_punishments WHERE state IN ('ended', 'revoked'))")
    Database.query("DELETE FROM dev_admin_ban_identifiers WHERE attempt_id > 0 AND ban_id IN (SELECT id FROM dev_admin_punishments WHERE state IN ('ended', 'revoked'))")
end

function Bans.learn(ban, person, attempt)
    local identifiers, signals, at = {}, {}, nowMs()
    for _, value in ipairs(person.identifiers) do
        local entry = ban.identifiers[value]
        if not entry or entry.strength ~= 'direct' then identifiers[#identifiers + 1] = { ban.id, value, 'direct', attempt, at } end
    end
    if ban.protect then
        for _, hash in ipairs(person.tokens) do
            if not ban.signals.token[hash] then signals[#signals + 1] = { ban.id, 'token', hash, attempt, at } end
        end
    end
    if #identifiers == 0 and #signals == 0 then return false end
    if #identifiers > 0 and Bans.linked(ban) >= Settings.values.maxLinks then return false, 'full' end
    Database.insertRows('INSERT INTO dev_admin_ban_identifiers (ban_id, identifier, strength, attempt_id, added_at)', identifiers,
        'ON DUPLICATE KEY UPDATE strength = VALUES(strength), attempt_id = VALUES(attempt_id)')
    Database.insertRows('INSERT INTO dev_admin_ban_signals (ban_id, kind, value, attempt_id, seen_at)', signals, 'ON DUPLICATE KEY UPDATE seen_at = VALUES(seen_at)')
    if not Bans.list[ban.id] then return false end
    for _, row in ipairs(identifiers) do addIdentifier(ban, row[2], 'direct', attempt) end
    for _, row in ipairs(signals) do addSignal(ban, 'token', row[3], attempt, at) end
    changed()
    return #identifiers > 0
end

function Bans.unlearn(ban, attempts)
    local wanted = {}
    for _, id in ipairs(attempts) do wanted[id] = true end
    if #attempts > 0 then
        local params = { ban.id }
        for _, id in ipairs(attempts) do params[#params + 1] = id end
        local marks = Database.marks(#attempts)
        Database.query(('DELETE FROM dev_admin_ban_identifiers WHERE ban_id = ? AND attempt_id IN (%s)'):format(marks), params)
        Database.query(('DELETE FROM dev_admin_ban_signals WHERE ban_id = ? AND attempt_id IN (%s)'):format(marks), params)
    end
    for identifier, entry in pairs(ban.identifiers) do
        if wanted[entry.attempt] then removeIdentifier(ban, identifier) end
    end
    for value, entry in pairs(ban.signals.token) do
        if wanted[entry.attempt] then removeSignal(ban, 'token', value) end
    end
    changed()
end

local function untilSaved(what, work)
    CreateThread(function()
        local warned = false
        while true do
            if Bans.loaded then
                local ok, problem = pcall(work)
                if ok then return end
                if not warned then Log.warn(('%s could not be saved yet and is tried again: %s'):format(what, problem)) end
                warned = true
            end
            Wait(Bans.loaded and 20000 or 500)
        end
    end)
end

local pending, revoked = {}, {}

local function findExternal(id)
    for _, ban in pairs(Bans.list) do
        if ban.source == 'txadmin' and ban.externalId == id then return ban end
    end
    return nil
end

AddEventHandler('txAdmin:events:playerBanned', function(data)
    if type(data) ~= 'table' then return end
    local externalId = cleanText(data.actionId, 64)
    local identifiers, known = {}, {}
    for _, value in ipairs(type(data.targetIds) == 'table' and data.targetIds or {}) do
        local identifier = Identity.normal(value, true)
        if identifier and not known[identifier] then
            known[identifier] = true
            identifiers[#identifiers + 1] = identifier
        end
    end
    local tokens = Identity.hashTokens(data.targetHwids)
    if externalId == '' or (#identifiers == 0 and #tokens == 0) then return end
    local expires = type(data.expiration) == 'number' and data.expiration > 0 and math.floor(data.expiration) * 1000 or nil
    if pending[externalId] then return end
    pending[externalId] = true
    untilSaved('A ban from txAdmin', function()
        if not revoked[externalId] and not findExternal(externalId) then
            local rows = Database.query("SELECT id FROM dev_admin_punishments WHERE source = 'txadmin' AND external_id = ? AND state NOT IN ('new', 'failed')", { externalId })
            if #rows == 0 then
                Bans.create({
                    name = data.targetName or 'Unknown', identifiers = identifiers, tokens = tokens, reason = data.reason, expiresAt = expires,
                    protect = true, source = 'txadmin', externalId = externalId, by = { id = 'txadmin', name = data.author or 'txAdmin' },
                })
            end
        end
        pending[externalId] = nil
    end)
end)

AddEventHandler('txAdmin:events:actionRevoked', function(data)
    if type(data) ~= 'table' or data.actionType ~= 'ban' then return end
    local externalId = cleanText(data.actionId, 64)
    if externalId == '' then return end
    revoked[externalId] = true
    untilSaved('A removed txAdmin ban', function()
        for _ = 1, 100 do
            if not pending[externalId] then break end
            Wait(50)
        end
        if pending[externalId] then error('the ban itself is still being saved') end
        local ban = findExternal(externalId)
        if ban then Bans.finish(ban, 'revoked', { id = 'txadmin', name = data.revokedBy or 'txAdmin' }, 'Removed in txAdmin.') end
    end)
end)

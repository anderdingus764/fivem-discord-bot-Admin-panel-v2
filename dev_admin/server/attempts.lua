Attempts = {}

local DAY = 86400000
local recent = {}

local function keyOf(account, ban, why, decision, enforced)
    return ('%s|%d|%s|%s|%s'):format(account, ban, why, decision, enforced and 1 or 0)
end

local function changed()
    TriggerEvent('dev_admin:changed', 'protection.queue')
end

function Attempts.load()
    recent = {}
    for _, row in ipairs(Database.query([[SELECT id, account, ban_id, why, decision, enforced, state, last_at FROM dev_admin_attempts
      WHERE state IN ('open', 'denied') OR last_at > ? ORDER BY id]], { nowMs() - DAY })) do
        if row.state == 'open' or row.state == 'denied' or row.state == 'done' or row.state == 'flag' or row.state == 'test' then
            recent[keyOf(row.account, row.ban_id, row.why, row.decision, row.enforced == 1)] = { id = row.id, at = row.last_at, status = row.state }
        end
    end
end

function Attempts.save(person, verdict, enforced)
    local at = nowMs()
    local account = person.account or ''
    local ban = verdict.ban and verdict.ban.id or 0
    local key = keyOf(account, ban, verdict.why, verdict.decision, enforced)
    local known = recent[key]
    if known and (known.status == 'open' or known.status == 'denied' or at - known.at < DAY) then
        known.at = at
        Database.update('UPDATE dev_admin_attempts SET tries = tries + 1, last_at = ?, name = ?, signals = ?, confidence = ? WHERE id = ?',
            { at, person.name, json.encode(verdict.signals), verdict.confidence, known.id })
        return known.id, false, known.status
    end
    local status = not enforced and verdict.decision ~= 'flag' and 'test' or verdict.decision == 'flag' and 'flag' or verdict.decision == 'hold' and 'open' or 'done'
    local id = Database.insert([[INSERT INTO dev_admin_attempts
      (created_at, last_at, tries, account, name, identifiers, ban_id, decision, why, confidence, signals, enforced, linked, state, reviewed_at, reviewed_by, reviewed_name, review_note)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, '', '', '')]], {
        at, at, account, person.name, table.concat(person.identifiers, ' '):sub(1, 700), ban, verdict.decision, verdict.why, verdict.confidence,
        json.encode(verdict.signals), enforced and 1 or 0, status,
    })
    recent[key] = { id = id, at = at, status = status }
    changed()
    return id, true, status
end

function Attempts.markLinked(id)
    Database.update('UPDATE dev_admin_attempts SET linked = 1 WHERE id = ?', { id })
end

function Attempts.get(id)
    local row = Database.query('SELECT * FROM dev_admin_attempts WHERE id = ?', { id })[1]
    if not row then return nil end
    local identifiers = {}
    for identifier in row.identifiers:gmatch('%S+') do
        if Identity.kind(identifier) then identifiers[#identifiers + 1] = identifier end
    end
    row.list = identifiers
    local ok, signals = pcall(json.decode, row.signals)
    row.signals = ok and type(signals) == 'table' and signals or {}
    return row
end

function Attempts.review(row, status, by, note)
    Database.update('UPDATE dev_admin_attempts SET state = ?, reviewed_at = ?, reviewed_by = ?, reviewed_name = ?, review_note = ? WHERE id = ?',
        { status, nowMs(), by.id, by.name, cleanText(note, 500), row.id })
    local key = keyOf(row.account, row.ban_id, row.why, row.decision, row.enforced == 1)
    recent[key] = status == 'denied' and { id = row.id, at = nowMs(), status = status } or nil
    Bans.version = Bans.version + 1
    changed()
end

function Attempts.banEnded(ban)
    for key in pairs(recent) do
        if key:match('^[^|]*|(%d+)|') == tostring(ban) then recent[key] = nil end
    end
    changed()
end

function Attempts.sweep()
    for key, entry in pairs(recent) do
        if entry.status ~= 'open' and entry.status ~= 'denied' and nowMs() - entry.at >= DAY then recent[key] = nil end
    end
end

local TITLES = {
    ban = 'Banned player tried to join',
    evasion = 'Ban evasion',
    match = 'Connection needs review',
    vpn = 'VPN or proxy',
    hosting = 'Hosting company address',
}

function Attempts.announce(id, person, verdict, enforced)
    if verdict.decision == 'flag' and not verdict.ban then return end
    local title = verdict.decision == 'flag' and 'Connection flagged' or TITLES[verdict.why] or 'Ban protection'
    local what
    if verdict.decision == 'flag' then what = 'let in and flagged'
    elseif not enforced then what = verdict.decision == 'hold' and 'let in, test mode is on. It would have waited for review' or 'let in, test mode is on. It would have been refused'
    else what = verdict.decision == 'hold' and 'waiting for review' or 'refused' end
    local case = id > 0 and ('Case R%d'):format(id) or 'Not saved, the database did not answer'
    local ban = verdict.ban and (', ban B%d of %s'):format(verdict.ban.id, verdict.ban.name) or ''
    if verdict.decision ~= 'flag' then
        Alerts.staff(title, ('%s: %s. %s%s.'):format(person.name, what, case, ban), 'warning')
    end
    Alerts.log('punishment_log', {
        action = title,
        target = person.name,
        reason = ('%s. %s%s.'):format(Messages.summary(verdict.signals), case, ban),
        after = what,
        level = verdict.decision == 'flag' and 'info' or 'warn',
    })
end

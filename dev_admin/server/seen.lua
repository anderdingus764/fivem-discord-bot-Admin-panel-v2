Seen = {}

local HEAD = 'INSERT INTO dev_admin_seen (account, kind, value, first_at, last_at, joins, trusted)'
local TAIL = 'ON DUPLICATE KEY UPDATE last_at = VALUES(last_at), joins = joins + VALUES(joins), trusted = VALUES(trusted)'

function Seen.history(account)
    local history = { identifiers = {}, tokens = {}, joins = 0, firstAt = nowMs(), new = true }
    if not account then return history end
    for _, row in ipairs(Database.query('SELECT kind, value, first_at, joins FROM dev_admin_seen WHERE account = ?', { account })) do
        if row.kind == 'account' then
            history.joins, history.firstAt, history.new = row.joins, row.first_at, false
        elseif row.kind == 'id' then
            history.identifiers[#history.identifiers + 1] = row.value
        elseif row.kind == 'token' then
            history.tokens[#history.tokens + 1] = row.value
        end
    end
    return history
end

function Seen.isRegular(history)
    local s = Settings.values
    return not history.new and history.joins >= s.regularJoins and nowMs() - history.firstAt >= s.regularDays * 86400000
end

function Seen.save(person, letIn, trusted)
    if not person.account then return end
    local at, joins, clean = nowMs(), letIn and 1 or 0, trusted and 1 or 0
    local rows = { { person.account, 'account', '', at, at, joins, clean } }
    local function add(kind, value)
        if value then rows[#rows + 1] = { person.account, kind, value, at, at, joins, clean } end
    end
    for _, identifier in ipairs(person.identifiers) do
        if identifier ~= person.account then add('id', identifier) end
    end
    for _, hash in ipairs(person.tokens) do add('token', hash) end
    add('ip', person.ip)
    add('range', person.range)
    Database.insertRows(HEAD, rows, TAIL)
end

function Seen.trust(account)
    Database.update('UPDATE dev_admin_seen SET trusted = 1 WHERE account = ?', { account })
end

function Seen.sharedTokens(ban, tokens, account)
    local without = Bans.accounts(ban)
    without[#without + 1] = account or ''
    local params = {}
    for _, hash in ipairs(tokens) do params[#params + 1] = hash end
    for _, value in ipairs(without) do params[#params + 1] = value end
    local rows = Database.query(([[SELECT value, COUNT(DISTINCT account) AS n FROM dev_admin_seen
      WHERE kind = 'token' AND trusted = 1 AND value IN (%s) AND account NOT IN (%s) GROUP BY value]]):format(Database.marks(#tokens), Database.marks(#without)), params)
    local shared = {}
    for _, row in ipairs(rows) do shared[row.value] = row.n end
    return shared
end

function Seen.accountsOn(ip)
    local rows = Database.query("SELECT COUNT(DISTINCT account) AS n FROM dev_admin_seen WHERE kind = 'ip' AND value = ? AND trusted = 1", { ip })
    return rows[1] and rows[1].n or 0
end

function Seen.newestAddresses()
    return Database.query("SELECT account, value FROM dev_admin_seen WHERE kind = 'ip' ORDER BY last_at DESC LIMIT 200")
end

function Seen.cleanUp()
    local before = nowMs() - Settings.values.retentionDays * 86400000
    Database.query('DELETE FROM dev_admin_seen WHERE last_at < ?', { before })
    Database.query('DELETE FROM dev_admin_ip_checks WHERE expires_at < ?', { nowMs() })
    Database.query("DELETE FROM dev_admin_attempts WHERE last_at < ? AND ban_id NOT IN (SELECT id FROM dev_admin_punishments WHERE state = 'active')", { before })
end

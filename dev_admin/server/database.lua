Database = { ready = false, problem = 'Not connected yet.' }

local MIGRATIONS = { '001_initial', '002_panel', '010_bans', '011_protection' }
local TIMEOUT = 15000

local function run(method, sql, params)
    if not isStarted('oxmysql') then error('oxmysql is not running', 0) end
    local answer = promise.new()
    local open = true
    local function finish(ok, value)
        if not open then return end
        open = false
        answer:resolve(ok and { value = value } or { failure = tostring(value) })
    end
    SetTimeout(TIMEOUT, function() finish(false, 'The database did not answer within 15 seconds') end)
    exports.oxmysql[method](nil, sql, params or {}, function(result, failure)
        finish(failure == nil or failure == false, failure or result)
    end, RESOURCE, true)
    local result = Citizen.Await(answer)
    if result.failure then error(result.failure, 0) end
    return result.value
end

function Database.query(sql, params) return run('query', sql, params) end
function Database.insert(sql, params) return run('insert', sql, params) end
function Database.update(sql, params) return run('update', sql, params) end

function Database.marks(count)
    return ('?, '):rep(count - 1) .. '?'
end

function Database.insertRows(head, rows, tail)
    if #rows == 0 then return end
    local params = {}
    for _, row in ipairs(rows) do
        for _, value in ipairs(row) do params[#params + 1] = value end
    end
    local one = ('(%s)'):format(Database.marks(#rows[1]))
    Database.query(('%s VALUES %s%s %s'):format(head, (one .. ', '):rep(#rows - 1), one, tail or ''), params)
end

local function migrate()
    Database.query([[CREATE TABLE IF NOT EXISTS dev_admin_migrations (
      name VARCHAR(64) NOT NULL,
      applied_at BIGINT NOT NULL,
      PRIMARY KEY (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4]])
    local done, applied = {}, 0
    for _, row in ipairs(Database.query('SELECT name FROM dev_admin_migrations')) do done[row.name] = true end

    for _, name in ipairs(MIGRATIONS) do
        if not done[name] then
            local text = LoadResourceFile(RESOURCE, ('migrations/%s.sql'):format(name))
            if not text then error(('migrations/%s.sql is missing. Upload dev_admin again.'):format(name), 0) end
            for statement in (text:gsub('%-%-[^\n]*', '') .. ';'):gmatch('([^;]+);') do
                if statement:match('%S') then Database.query(statement:match('^%s*(.-)%s*$')) end
            end
            Database.insert('INSERT INTO dev_admin_migrations (name, applied_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE applied_at = VALUES(applied_at)', { name, nowMs() })
            applied = applied + 1
        end
    end
    return applied
end

function Database.connect()
    local ok, result = pcall(migrate)
    Database.ready = ok
    Database.problem = ok and nil or tostring(result)
    return ok, result
end

local function person(value)
    if type(value) == 'table' then return tostring(value.id or ''):sub(1, 64), cleanText(value.name, 64) end
    if value then return playerIdentity(value), playerName(value) end
    return '', ''
end

local HISTORY = [[INSERT INTO dev_admin_actions
  (created_at, actor_id, actor_name, actor_rank, target_id, target_name, action, result, reason, before_value, after_value, kind)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)]]
local unsaved, saving = {}, false

local function saveLater(values)
    if #unsaved >= 1000 then return end
    unsaved[#unsaved + 1] = values
    if saving then return end
    saving = true
    CreateThread(function()
        while #unsaved > 0 do
            Wait(15000)
            while #unsaved > 0 and pcall(Database.insert, HISTORY, unsaved[1]) do table.remove(unsaved, 1) end
        end
        saving = false
        Log.info('All history entries are saved now.')
    end)
end

function Database.record(entry)
    local actorId, actorName = person(entry.actor)
    local targetId, targetName = person(entry.target)
    local values = {
        nowMs(),
        actorId,
        actorName,
        entry.rank or '',
        targetId,
        targetName,
        cleanText(entry.action, 100),
        entry.result or 'done',
        cleanText(entry.reason, 500),
        cleanText(entry.before, 500),
        cleanText(entry.after, 500),
        entry.kind or '',
    }
    CreateThread(function()
        local ok, problem = pcall(Database.insert, HISTORY, values)
        if ok then return end
        saveLater(values)
        Log.warn(('A history entry could not be saved yet and is tried again: %s'):format(problem))
    end)
end

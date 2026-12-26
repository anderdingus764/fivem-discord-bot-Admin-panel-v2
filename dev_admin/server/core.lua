RESOURCE = GetCurrentResourceName()

Log = { recent = {} }

function Log.info(text)
    print(('[dev_admin] %s'):format(text))
end

function Log.warn(text)
    print(('^3[dev_admin] %s^7'):format(text))
    if Log.recent[#Log.recent] ~= text then Log.recent[#Log.recent + 1] = text end
    if #Log.recent > 5 then table.remove(Log.recent, 1) end
end

local lastTimes = {}

function oncePer(key, ms)
    local time = GetGameTimer()
    if lastTimes[key] and time - lastTimes[key] < ms then return false end
    lastTimes[key] = time
    return true
end

function isStarted(name)
    return GetResourceState(name) == 'started'
end

function validSource(value)
    if type(value) == 'string' and value:match('^%d%d?%d?%d?%d?%d?$') then value = tonumber(value) end
    if type(value) ~= 'number' or value ~= math.floor(value) or value < 1 or value >= 1000000 then return nil end
    return math.floor(value)
end

function cleanText(value, max)
    if type(value) ~= 'string' and type(value) ~= 'number' then return '' end
    local text = tostring(value)
    if not utf8.len(text) then text = text:gsub('[\128-\255]', '?') end
    text = text:gsub('%^%d', ''):gsub('[%c\127]+', ' '):match('^%s*(.-)%s*$')
    if utf8.len(text) > max then text = text:sub(1, utf8.offset(text, max + 1) - 1) end
    return text
end

function nowMs()
    return os.time() * 1000
end

local MONTHS = { 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December' }

function dateText(ms)
    local seconds = math.floor(ms / 1000)
    local z = seconds // 86400 + 719468
    local era = z // 146097
    local doe = z - era * 146097
    local yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    local doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    local mp = (5 * doy + 2) // 153
    local day = doy - (153 * mp + 2) // 5 + 1
    local month = mp < 10 and mp + 3 or mp - 9
    local year = yoe + era * 400 + (month <= 2 and 1 or 0)
    return ('%d %s %d, %02d:%02d UTC'):format(day, MONTHS[month], year, seconds % 86400 // 3600, seconds % 3600 // 60)
end

function playerName(src)
    local name = cleanText(GetPlayerName(tostring(src)), 64)
    return name ~= '' and name or ('Player %d'):format(src)
end

function playerIdentity(src)
    return GetPlayerIdentifierByType(tostring(src), 'discord') or GetPlayerIdentifierByType(tostring(src), 'license') or ('player:%d'):format(src)
end

function notify(src, title, message, kind)
    TriggerClientEvent('dev_admin:notify', src, { title = title, message = message, type = kind or 'inform' })
end

function gather(limit, tasks)
    local answer = promise.new()
    local open, left, results = true, #tasks, {}
    if left == 0 then return results end
    local function finish()
        if not open then return end
        open = false
        answer:resolve(true)
    end
    for i, task in ipairs(tasks) do
        CreateThread(function()
            local ok, value = pcall(task)
            if open then results[i] = { ok = ok, value = value } end
            left = left - 1
            if left == 0 then finish() end
        end)
    end
    SetTimeout(limit, finish)
    Citizen.Await(answer)
    return results
end

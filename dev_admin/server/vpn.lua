Vpn = { problem = nil, lookups = 0 }

local URL = 'https://proxycheck.io/v3/%s?key=%s&tag=0&p=0&ver=24-June-2026'
local TIMEOUT = 1800
local CLEAN_FOR, ANONYMOUS_FOR = 3600000, 900000

local key
local cache, waiting = {}, {}
local failures, pausedUntil = 0, 0

function Vpn.load()
    key = GetConvar('dev_admin_vpn_key', '')
    if not key:match('^[%w%-]+$') or key:upper():find('KEY_FROM', 1, true) then key = nil end
    Vpn.problem = nil
end

function Vpn.hasKey()
    return key ~= nil
end

local function pause(ms, problem)
    pausedUntil = GetGameTimer() + ms
    Vpn.problem = problem
    if oncePer('vpn', 600000) then
        Log.warn(('The VPN check is not available: %s Players get in and are flagged.'):format(problem))
        Alerts.staff('VPN check not available', 'New players are let in without it and marked for a later look.', 'warning')
    end
end

local function failed(problem)
    failures = failures + 1
    if failures >= 3 then
        failures = 0
        pause(60000, problem)
    else
        Vpn.problem = problem
    end
end

local function read(body)
    local ok, data = pcall(json.decode, body or '')
    if not ok or type(data) ~= 'table' or (data.status ~= 'ok' and data.status ~= 'warning') then return nil end
    for _, value in pairs(data) do
        local d = type(value) == 'table' and value.detections
        if type(d) == 'table' then
            local mobile = type(value.network) == 'table' and value.network.type == 'Wireless'
            local confidence = type(d.confidence) == 'number' and math.floor(d.confidence) or 0
            local kind = d.tor == true and 'tor' or d.vpn == true and 'vpn' or d.proxy == true and 'proxy' or nil
            if kind then return { state = 'anonymous', kind = kind, confidence = confidence, mobile = mobile } end
            if d.hosting == true then return { state = 'hosting', confidence = confidence, mobile = mobile } end
            return { state = 'clean', confidence = 0, mobile = mobile }
        end
    end
    return nil
end

local function remember(ip, result)
    local at = nowMs()
    local expires = at + (result.state == 'anonymous' and ANONYMOUS_FOR or CLEAN_FOR)
    cache[ip] = { result = result, expires = expires }
    CreateThread(function()
        pcall(Database.query, [[INSERT INTO dev_admin_ip_checks (address, checked_at, expires_at, result, confidence, mobile) VALUES (?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE checked_at = VALUES(checked_at), expires_at = VALUES(expires_at), result = VALUES(result), confidence = VALUES(confidence), mobile = VALUES(mobile)]],
            { ip, at, expires, result.kind or result.state, result.confidence, result.mobile and 1 or 0 })
    end)
end

function Vpn.loadCache()
    for _, row in ipairs(Database.query('SELECT address, expires_at, result, confidence, mobile FROM dev_admin_ip_checks WHERE expires_at > ?', { nowMs() })) do
        local plain = row.result == 'clean' or row.result == 'hosting'
        cache[row.address] = {
            expires = row.expires_at,
            result = { state = plain and row.result or 'anonymous', kind = not plain and row.result or nil, confidence = row.confidence, mobile = row.mobile == 1 },
        }
    end
end

function Vpn.sweep()
    for ip, entry in pairs(cache) do
        if entry.expires <= nowMs() then cache[ip] = nil end
    end
end

local function request(address, ip)
    local list = {}
    waiting[ip] = list
    local open = true
    local function answer(result)
        if waiting[ip] ~= list then return end
        waiting[ip] = nil
        for _, p in ipairs(list) do p:resolve(result) end
    end
    SetTimeout(TIMEOUT, function()
        if not open then return end
        open = false
        failed('It did not answer in time.')
        answer({ state = 'unknown' })
    end)
    Vpn.lookups = Vpn.lookups + 1
    PerformHttpRequest(URL:format(address.text, key), function(status, body)
        local result = status == 200 and read(body) or nil
        if result then
            remember(ip, result)
            failures = 0
            if open then Vpn.problem = nil end
        end
        if not open then return end
        open = false
        if result then return answer(result) end
        if status == 429 then pause(600000, 'The daily limit is used up.')
        elseif status == 401 or status == 403 then pause(600000, 'proxycheck.io does not accept the key.')
        else failed('It gave no usable answer.') end
        answer({ state = 'unknown' })
    end, 'GET', '', {}, { followLocation = false })
end

function Vpn.check(person)
    if not key or Settings.values.vpn == 'off' and Settings.values.hosting == 'off' or not Network.trusted() then return { state = 'off' } end
    if not person.ip then return { state = 'off' } end
    local known = cache[person.ip]
    if known and known.expires > nowMs() then return known.result end
    if GetGameTimer() < pausedUntil then return { state = 'unknown' } end
    if not waiting[person.ip] then request(person.address, person.ip) end
    if not waiting[person.ip] then return cache[person.ip] and cache[person.ip].result or { state = 'unknown' } end
    local p = promise.new()
    table.insert(waiting[person.ip], p)
    return Citizen.Await(p)
end

Live = {}

local TICK = 500
local MOST = 16
local BIG = 6000
local watches = {}
local running = false
local pushes = 0
local PROTECTION = { overview = true, queue = true, attempts = true, case = true, bans = true, ban = true, exceptions = true, settings = true }

local function lose(src, id, watch, message, reason)
    watch.sent = nil
    if watch.lost == message then return end
    watch.lost = message
    TriggerClientEvent('dev_admin:lost', src, id, reason or 'failed', message)
end

local function value(src, watch)
    if watch.topic:match('^protection%.') then
        local ok, result, why = Staff.read(src, watch.topic, watch.args)
        if ok then return result end
        return nil, result, why
    end
    local topic = Panel.topics[watch.topic]
    local access, message = Access.staff(src)
    if topic.always then return topic.run(src, watch.args, access, message) end
    if not access then return nil, message, Access.connected and 'denied' or 'offline' end
    if not Panel.allowed(src, topic.permission) then return nil, 'Your role does not allow this.', 'denied' end
    return topic.run(src, watch.args, access)
end

local function refresh(src, id, watch)
    watch.busy, watch.dirty, watch.at = true, false, GetGameTimer()
    CreateThread(function()
        local ok, result, problem, reason = pcall(value, src, watch)
        watch.busy = false
        if not watches[src] or watches[src][id] ~= watch then return end
        if not ok then
            if oncePer('topic ' .. watch.topic, 60000) then Log.warn(('%s could not be read: %s'):format(watch.topic, result)) end
            return lose(src, id, watch, 'The server could not read this. Try again in a moment.', 'failed')
        end
        if result == nil then return lose(src, id, watch, problem or 'There is nothing here.', reason) end
        local text = json.encode(result)
        if text == watch.sent then return end
        watch.sent, watch.lost = text, nil
        pushes = pushes + 1
        if #text > BIG then TriggerLatentClientEvent('dev_admin:data', src, 400000, id, pushes, result, nowMs())
        else TriggerClientEvent('dev_admin:data', src, id, pushes, result, nowMs()) end
    end)
end

local function period(watch)
    if watch.topic:match('^protection%.') then return 15000 end
    return (Panel.topics[watch.topic].every or 5) * 1000
end

local function loop()
    if running then return end
    running = true
    CreateThread(function()
        while next(watches) do
            local now = GetGameTimer()
            for src, list in pairs(watches) do
                for id, watch in pairs(list) do
                    if not watch.busy and (watch.dirty or (watch.every > 0 and now - watch.at >= watch.every)) then refresh(src, id, watch) end
                end
            end
            Wait(TICK)
        end
        running = false
    end)
end

function Live.touch(topic, only)
    for src, list in pairs(watches) do
        if not only or only == src then
            for _, watch in pairs(list) do
                if (not topic and watch.every > 0) or watch.topic == topic then watch.dirty = true end
            end
        end
    end
end

function Live.watching(src)
    return watches[src] ~= nil
end

function Live.add(src, id, topic, args)
    if not Panel.topics[topic] and not PROTECTION[topic:match('^protection%.(%a+)$') or ''] then return Guard.forged(src, 'dev_admin:watch', 'an unknown page') end
    if Panel.topics[topic] then
        local check = Panel.topics[topic].args
        if (check and not check(args)) or (not check and args ~= nil) then return Guard.forged(src, 'dev_admin:watch', 'wrong data') end
    end
    local list = watches[src] or {}
    local count, oldest = 0, nil
    for other in pairs(list) do
        count = count + 1
        if not oldest or other < oldest then oldest = other end
    end
    if count >= MOST then list[oldest] = nil end
    watches[src] = list
    local watch = { topic = topic, args = args, at = 0 }
    watch.every = period(watch)
    list[id] = watch
    refresh(src, id, watch)
    loop()
end

function Live.drop(src, id)
    local list = watches[src]
    if not list then return end
    if id then list[id] = nil end
    if not id or not next(list) then watches[src] = nil end
end

AddEventHandler('dev_admin:changed', function(topic)
    Live.touch(topic)
    Live.touch('punishments')
    Players.forget()
    Live.touch('player')
end)

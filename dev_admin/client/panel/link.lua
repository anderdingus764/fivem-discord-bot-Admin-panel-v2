Link = { open = false }

local OFF = 'Staff tools are off right now.'
local number = 0
local calls, watches, byPage = {}, {}, {}
local sky = {}

for _, name in ipairs({ 'EXTRASUNNY', 'CLEAR', 'CLOUDS', 'OVERCAST', 'SMOG', 'FOGGY', 'CLEARING', 'RAIN', 'THUNDER', 'SNOWLIGHT', 'BLIZZARD', 'XMAS', 'HALLOWEEN' }) do
    sky[joaat(name) & 0xffffffff] = name
end

function Link.place(at)
    local x, y, z = at.x + 0.0, at.y + 0.0, at.z + 0.0
    local hash = GetStreetNameAtCoord(x, y, z)
    local street = hash and hash ~= 0 and GetStreetNameFromHashKey(hash) or ''
    local zone = GetLabelText(GetNameOfZone(x, y, z)) or ''
    if zone == 'NULL' then zone = '' end
    if street ~= '' and zone ~= '' then return ('%s, %s'):format(street, zone) end
    return street ~= '' and street or zone ~= '' and zone or 'Out in the open'
end

local SHAPE = {}

function SHAPE.player(value)
    if value.at then value.place = Link.place(value.at) end
    for _, car in ipairs(value.vehicles or {}) do
        if car.at then car.place = Link.place(car.at) end
    end
    return value
end

function SHAPE.world(value)
    if not value.hour then value.hour, value.minute = GetClockHours(), GetClockMinutes() end
    if not value.weather then value.weather = sky[GetPrevWeatherTypeHashName() & 0xffffffff] or 'CLEAR' end
    return value
end

function Link.call(name, args, reply)
    if not Link.open then return reply(false, OFF, 'offline') end
    number = number + 1
    calls[number] = reply
    TriggerServerEvent('dev_admin:call', number, name, args)
end

RegisterNetEvent('dev_admin:answer', function(id, ok, text, reason)
    local reply = calls[id]
    calls[id] = nil
    if reply then reply(ok, text, reason) end
end)

RegisterNetEvent('dev_admin:data', function(id, order, value, at)
    local watch = watches[id]
    if not watch or order < watch.order then return end
    watch.order = order
    local shape = SHAPE[watch.topic]
    Screen.send({ type = 'data', id = watch.page, value = shape and shape(value) or value, at = at })
end)

RegisterNetEvent('dev_admin:lost', function(id, reason, message)
    local watch = watches[id]
    if watch then Screen.send({ type = 'lost', id = watch.page, reason = reason, message = message }) end
end)

local function drop(page)
    local id = byPage[page]
    if not id then return end
    byPage[page], watches[id] = nil, nil
    TriggerServerEvent('dev_admin:unwatch', id)
end

function Link.forget()
    for page in pairs(byPage) do drop(page) end
end

function Link.set(open)
    if Link.open == open then return end
    Link.open = open
    if open then return end
    for id, reply in pairs(calls) do
        calls[id] = nil
        reply(false, OFF, 'offline')
    end
    watches, byPage = {}, {}
    Spot.watch(nil)
end

RegisterNUICallback('call', function(data, answer)
    answer({})
    if type(data) ~= 'table' or type(data.name) ~= 'string' then return end
    Link.call(data.name, type(data.args) == 'table' and data.args or {}, function(ok, text, reason)
        Screen.send({ type = 'answer', id = data.id, ok = ok, text = text, reason = reason })
    end)
end)

RegisterNUICallback('watch', function(data, answer)
    answer({})
    if type(data) ~= 'table' or type(data.topic) ~= 'string' or type(data.id) ~= 'number' then return end
    if not Link.open then return Screen.send({ type = 'lost', id = data.id, reason = 'offline', message = OFF }) end
    if data.topic == 'spot' then return Spot.watch(data.id) end
    number = number + 1
    watches[number], byPage[data.id] = { page = data.id, topic = data.topic, order = 0 }, number
    TriggerServerEvent('dev_admin:watch', number, data.topic, { value = data.args })
end)

RegisterNUICallback('unwatch', function(data, answer)
    answer({})
    if type(data) ~= 'table' then return end
    if Spot.page == data.id then return Spot.watch(nil) end
    drop(data.id)
end)

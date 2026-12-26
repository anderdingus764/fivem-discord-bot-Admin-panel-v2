World = { time = nil, weather = nil, changed = nil }

local TIME, WEATHER = 'dev_admin:time', 'dev_admin:weather'
local RADII = { 25, 50, 100, 200 }
local SKIES = {
    EXTRASUNNY = 'Blazing sun', CLEAR = 'Clear', CLOUDS = 'Clouds', OVERCAST = 'Overcast', SMOG = 'Smog', FOGGY = 'Fog', CLEARING = 'Drizzle',
    RAIN = 'Rain', THUNDER = 'Thunder', SNOWLIGHT = 'Light snow', BLIZZARD = 'Blizzard', XMAS = 'Deep snow',
}
local ticking = false

function World.problem()
    if not isStarted('vMenu.Enhanced') then return nil end
    local time = GetConvar('vMenu.Enhanced.TimeOptions.Enabled', 'false') == 'true'
    local weather = GetConvar('vMenu.Enhanced.WeatherOptions.Enabled', 'false') == 'true'
    if not time and not weather then return nil end
    return 'vMenu controls the time and weather on this server. To use these controls, set vMenu.Enhanced.TimeOptions.Enabled and vMenu.Enhanced.WeatherOptions.Enabled to false in configuration.cfg.'
end

local function minutesNow()
    local t = World.time
    if not t then return nil end
    if t.paused then return t.minutes end
    return (t.minutes + (GetGameTimer() - t.at) // 2000) % 1440
end

local function share()
    local minutes = minutesNow()
    GlobalState[TIME] = minutes and { hour = minutes // 60, minute = minutes % 60, paused = World.time.paused } or nil
end

local function tick()
    if ticking then return end
    ticking = true
    CreateThread(function()
        while World.time and not World.time.paused do
            Wait(10000)
            if World.time and not World.time.paused then share() end
        end
        ticking = false
    end)
end

local function who(src)
    World.changed = { by = playerName(src), at = nowMs() }
end

local function clock(minutes)
    return ('%02d:%02d'):format(minutes // 60, minutes % 60)
end

Panel.calls['world.time'] = {
    permission = 'world.use',
    fields = { hour = 'number', minute = 'number', paused = 'boolean' },
    run = function(src, args, access)
        if args.hour < 0 or args.hour > 23 or args.minute < 0 or args.minute > 59 then return nil, 'This time does not exist.' end
        local problem = World.problem()
        if problem then return nil, problem end
        local before = minutesNow()
        World.time = { minutes = args.hour * 60 + args.minute, at = GetGameTimer(), paused = args.paused }
        who(src)
        share()
        tick()
        local text = clock(World.time.minutes)
        Panel.record(src, access, { kind = 'server', did = 'set the time to', target = args.paused and ('%s, stopped'):format(text) or text, title = 'Set the time', before = before and clock(before) or nil, after = text })
        return args.paused and ('It is %s for everybody, and the clock is stopped.'):format(text) or ('It is %s for everybody.'):format(text)
    end,
}

Panel.calls['world.weather'] = {
    permission = 'world.use',
    fields = { weather = 'word' },
    run = function(src, args, access)
        local name = SKIES[args.weather]
        if not name then return nil, 'This weather does not exist.' end
        local problem = World.problem()
        if problem then return nil, problem end
        local before = World.weather and SKIES[World.weather] or nil
        World.weather = args.weather
        GlobalState[WEATHER] = args.weather
        who(src)
        Panel.record(src, access, { kind = 'server', did = 'set the weather to', target = name:lower(), title = 'Set the weather', before = before, after = name })
        return 'The weather is changing for everybody.'
    end,
}

Panel.calls['world.announce'] = {
    permission = 'world.announce',
    fields = { text = 'text' },
    limit = 3,
    run = function(src, args, access)
        local text = Panel.words(args.text, 3, 250)
        if not text then return nil, 'Write something first.' end
        TriggerClientEvent('dev_admin:message', -1, { kind = 'announcement', title = 'Announcement', text = text })
        Panel.record(src, access, { kind = 'server', did = 'announced', reason = text, title = 'Announcement to everybody' })
        return 'Everybody can see it.'
    end,
}

local function around(here, radius)
    local found = { cars = {}, peds = {}, props = {} }
    local function add(list, entity, check)
        if not DoesEntityExist(entity) or GetEntityRoutingBucket(entity) ~= here.bucket then return end
        local distance = Panel.apart(GetEntityCoords(entity), here)
        if distance <= radius and check() then list[#list + 1] = { entity = entity, distance = distance } end
    end
    for _, entity in ipairs(GetAllVehicles()) do add(found.cars, entity, function() return Cars.free(entity) end) end
    for _, entity in ipairs(GetAllPeds()) do add(found.peds, entity, function() return not IsPedAPlayer(entity) end) end
    for _, entity in ipairs(GetAllObjects()) do add(found.props, entity, function() return (GetEntityAttachedTo(entity) or 0) == 0 end) end
    return found
end

Panel.topics.world = {
    permission = { 'world.use', 'world.cleanup' },
    every = 4,
    run = function(src)
        local here = Panel.point(src)
        local near = {}
        if here and Access.can(src, 'world.cleanup') then
            local found = around(here, RADII[#RADII])
            for i, radius in ipairs(RADII) do
                local n = { radius = radius, cars = 0, peds = 0, props = 0 }
                for kind, list in pairs(found) do
                    for _, entry in ipairs(list) do
                        if entry.distance <= radius then n[kind] = n[kind] + 1 end
                    end
                end
                near[i] = n
            end
        end
        local minutes = minutesNow()
        return { hour = minutes and minutes // 60, minute = minutes and minutes % 60, paused = World.time ~= nil and World.time.paused, weather = World.weather, changed = World.changed, near = near }
    end,
}

Panel.calls['world.cleanup'] = {
    permission = 'world.cleanup',
    fields = { radius = 'number', cars = 'boolean', peds = 'boolean', props = 'boolean' },
    limit = 4,
    run = function(src, args, access)
        local valid = false
        for _, radius in ipairs(RADII) do valid = valid or radius == args.radius end
        if not valid or not (args.cars or args.peds or args.props) then return nil, 'Choose what to clean up.' end
        local here = Panel.point(src)
        if not here then return nil, 'Your character is not ready yet.' end
        if args.cars and Cars.problem() then return nil, 'ox_core is not running, so nobody can tell which vehicles belong to a player. Leave out the vehicles.' end
        local found, count, left = around(here, args.radius), { cars = 0, peds = 0, props = 0 }, 0
        local chosen = {}
        for _, kind in ipairs({ 'cars', 'peds', 'props' }) do
            if args[kind] then
                for _, entry in ipairs(found[kind]) do chosen[#chosen + 1] = { kind = kind, entity = entry.entity } end
            end
        end
        if #chosen == 0 then return nil, 'There is nothing to clean up here.' end
        for i, entry in ipairs(chosen) do
            if DoesEntityExist(entry.entity) then
                if entry.kind ~= 'cars' then DeleteEntity(entry.entity)
                elseif Cars.free(entry.entity) then Cars.remove(entry.entity)
                else entry.spared = true end
            end
            if i % 40 == 0 then Wait(0) end
        end
        Panel.waitFor(2000, function()
            for _, entry in ipairs(chosen) do
                if not entry.spared and DoesEntityExist(entry.entity) then return false end
            end
            return true
        end)
        for _, entry in ipairs(chosen) do
            if not entry.spared then
                if DoesEntityExist(entry.entity) then left = left + 1 else count[entry.kind] = count[entry.kind] + 1 end
            end
        end
        local text = ('%s, %s and %s'):format(Panel.plural(count.cars, 'vehicle'), Panel.plural(count.peds, 'ped'), Panel.plural(count.props, 'object'))
        Panel.record(src, access, { kind = 'server', did = 'cleaned up', target = ('%d m around them'):format(args.radius), title = 'Cleaned up an area', after = ('Removed %s'):format(text), level = 'warn' })
        if left > 0 then return ('%s could not be removed. The rest of the area is clean.'):format(Panel.plural(left, 'thing')) end
        return 'The area is clean.'
    end,
}

function World.reset()
    GlobalState[TIME], GlobalState[WEATHER] = nil, nil
end

World = {}

local TIME, WEATHER = 'dev_admin:time', 'dev_admin:weather'
local clock, ticking = nil, false
local sky, change = nil, 0

local function setClock(minutes)
    local whole = math.floor(minutes) % 1440
    NetworkOverrideClockTime(whole // 60, whole % 60, math.floor((minutes % 1) * 60))
end

local function tick()
    if ticking then return end
    ticking = true
    CreateThread(function()
        while clock do
            setClock(clock.paused and clock.minutes or clock.minutes + (GetGameTimer() - clock.at) / 2000)
            Wait(clock.paused and 100 or 500)
        end
        NetworkClearClockTimeOverride()
        ticking = false
        if clock then tick() end
    end)
end

local function onTime(value)
    if type(value) ~= 'table' or type(value.hour) ~= 'number' then
        clock = nil
        return
    end
    clock = { minutes = value.hour * 60 + value.minute, paused = value.paused == true, at = GetGameTimer() }
    tick()
end

local function onWeather(name)
    change = change + 1
    local mine = change
    if type(name) ~= 'string' then
        if sky then
            ClearOverrideWeather()
            ClearWeatherTypePersist()
            sky = nil
        end
        return
    end
    sky = name
    CreateThread(function()
        ClearOverrideWeather()
        ClearWeatherTypePersist()
        SetWeatherTypeOvertimePersist(name, 15.0)
        Wait(15000)
        if change ~= mine then return end
        SetWeatherTypeNowPersist(name)
        SetOverrideWeather(name)
    end)
end

AddStateBagChangeHandler(TIME, 'global', function(_, _, value) onTime(value) end)
AddStateBagChangeHandler(WEATHER, 'global', function(_, _, value) onWeather(value) end)

CreateThread(function()
    if GlobalState[TIME] then onTime(GlobalState[TIME]) end
    if GlobalState[WEATHER] then onWeather(GlobalState[WEATHER]) end
end)

function World.stop()
    if clock then NetworkClearClockTimeOverride() end
    onWeather(nil)
    clock = nil
end

Activity = { idle = false }

local running = false
local lastInput = 0
local cursorX, cursorY, menuX, menuY = 0, 0, 0, 0

local AXES = { 1, 2, 30, 31, 59 }
local BUTTONS = { 21, 22, 23, 24, 25, 71, 72, 245, 249 }

local function anyInput()
    for _, control in ipairs(AXES) do
        if math.abs(GetControlNormal(0, control)) > 0.05 or math.abs(GetDisabledControlNormal(0, control)) > 0.05 then return true end
    end
    for _, control in ipairs(BUTTONS) do
        if IsControlPressed(0, control) or IsDisabledControlPressed(0, control) then return true end
    end
    if NetworkIsPlayerTalking(PlayerId()) then return true end

    local moved = false
    if IsNuiFocused() then
        local x, y = GetNuiCursorPosition()
        moved = x ~= cursorX or y ~= cursorY
        cursorX, cursorY = x, y
    elseif IsPauseMenuActive() then
        local x, y = GetDisabledControlNormal(0, 239), GetDisabledControlNormal(0, 240)
        moved = x ~= menuX or y ~= menuY
        menuX, menuY = x, y
    end
    return moved
end

local function report(idle, seconds)
    Activity.idle = idle
    TriggerServerEvent('dev_admin:activity', idle, seconds)
end

function Activity.start(alreadyIdle)
    if running then return end
    running = true
    Activity.idle = alreadyIdle == true
    lastInput = GetGameTimer() - (Activity.idle and Config.idleMinutes * 60000 or 0)
    CreateThread(function()
        local limit = Config.idleMinutes * 60000
        while running do
            Wait(500)
            if not running then break end
            local now = GetGameTimer()
            if anyInput() then
                lastInput = now
                if Activity.idle then report(false, 0) end
            elseif not Activity.idle and now - lastInput >= limit then
                report(true, math.min(3600, (now - lastInput) // 1000))
            end
        end
    end)
end

function Activity.stop()
    running = false
    Activity.idle = false
end

function Activity.agree(serverIdle)
    if running and serverIdle ~= Activity.idle then
        report(Activity.idle, Activity.idle and math.min(3600, (GetGameTimer() - lastInput) // 1000) or 0)
    end
end

Held = { frozen = false, warned = false }

local HOLD = 3.0
local running = false

local function loop()
    if running then return end
    running = true
    CreateThread(function()
        local pressed, holding = 0.0, false
        while Held.frozen or Held.warned do
            Tools.block()
            if Held.warned then
                local down = IsDisabledControlPressed(0, 22) and true or false
                pressed = down and pressed + math.min(0.1, GetFrameTime()) or 0.0
                if down ~= holding then
                    holding = down
                    Screen.show({ warned = { by = Held.warned.by, reason = Held.warned.reason, holding = down } })
                end
                if pressed >= HOLD then
                    local id = Held.warned.id
                    Held.warned, pressed, holding = false, 0.0, false
                    Screen.show({ warned = false })
                    TriggerServerEvent('dev_admin:warned', id)
                end
            end
            Wait(0)
        end
        running = false
        if Held.frozen or Held.warned then loop() end
    end)
end

function Held.freeze(on)
    Held.frozen, Body.frozen = on, on
    local car = GetVehiclePedIsIn(PlayerPedId(), false)
    if car ~= 0 and (NetworkHasControlOfEntity(car) or not on) then FreezeEntityPosition(car, on) end
    Body.apply()
    Screen.show({ frozen = on })
    if on then loop() end
end

RegisterNetEvent('dev_admin:warning', function(id, by, reason)
    local untilAt = GetGameTimer() + 30000
    while not Screen.ready and GetGameTimer() < untilAt do Wait(500) end
    if not Screen.ready then
        UI.notify({ title = ('Warning from %s'):format(by), message = reason, type = 'warning', duration = 20000 })
        TriggerServerEvent('dev_admin:warned', id)
        return
    end
    Screen.close()
    Held.warned = { id = id, by = by, reason = reason }
    Screen.show({ warned = { by = by, reason = reason, holding = false } })
    loop()
end)

RegisterNetEvent('dev_admin:message', function(message)
    if type(message) ~= 'table' or type(message.text) ~= 'string' then return end
    Screen.alert({ id = ('m%d'):format(GetGameTimer()), kind = 'message', title = message.title, text = message.text, seconds = message.kind == 'announcement' and 18 or 14 })
    TriggerEvent('chat:addMessage', { args = { message.title, message.text } })
end)

Screen = { ready = false, mode = 'closed', cursor = false }

local waiting = {}
local shown = { tools = {}, speed = 2, watching = false, spot = false, frozen = false, warned = false }
local silent, guarding, wanted = 0, false, false

function Screen.send(message)
    if Screen.ready then return SendNUIMessage(message) end
    waiting[#waiting + 1] = message
    if #waiting > 40 then table.remove(waiting, 1) end
end

function Screen.show(change)
    for key, value in pairs(change) do shown[key] = value end
    if Screen.ready then SendNUIMessage({ type = 'screen', screen = change }) end
end

function Screen.alert(alert)
    Screen.send({ type = 'alert', alert = alert })
end

local function focus(on)
    if Screen.cursor == on then return end
    Screen.cursor, silent = on, 0
    SetNuiFocus(on, on)
    if not on or guarding then return end
    guarding = true
    CreateThread(function()
        while Screen.cursor do
            Wait(500)
            silent = silent + 1
            if Screen.cursor and silent >= 14 then
                Screen.close()
                Link.forget()
                UI.notify({ title = 'Staff panel', message = 'The panel stopped answering, so it was closed and your mouse is free again.', type = 'warning' })
            end
        end
        guarding = false
    end)
end

function Screen.close()
    Screen.mode, wanted = 'closed', false
    focus(false)
    if Screen.ready then SendNUIMessage({ type = 'close' }) end
end

local function keys()
    return {
        panel = UI.keyName('dev_admin_open') or Config.key,
        pop = UI.keyName('dev_admin_pop') or 'F7',
        claim = UI.keyName('dev_admin_claim') or 'F9',
    }
end

function Screen.open(place)
    if IsPauseMenuActive() then return end
    if not Screen.ready then
        wanted = { place = place }
        UI.notify({ title = 'Staff panel', message = 'The panel is still loading. It opens in a moment.' })
        return
    end
    wanted = false
    SendNUIMessage({ type = 'keys', keys = keys() })
    SendNUIMessage({ type = 'open', place = place })
end

function Screen.point()
    if Screen.mode ~= 'pop' or Screen.cursor then return end
    focus(true)
    SendNUIMessage({ type = 'cursor', on = true })
end

RegisterNUICallback('ready', function(_, answer)
    answer({})
    Screen.ready = true
    SendNUIMessage({ type = 'keys', keys = keys() })
    SendNUIMessage({ type = 'screen', screen = shown })
    for _, message in ipairs(waiting) do SendNUIMessage(message) end
    waiting = {}
    if wanted and Link.open then Screen.open(wanted.place) end
end)

RegisterNUICallback('alive', function(_, answer)
    silent = 0
    answer({})
end)

RegisterNUICallback('move', function(data, answer)
    answer({})
    local mode = type(data) == 'table' and data.mode or 'closed'
    if mode ~= 'panel' and mode ~= 'pop' or not Link.open then mode = 'closed' end
    Screen.mode = mode
    focus(mode ~= 'closed' and data.cursor == true)
end)

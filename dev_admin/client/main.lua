local state = false
local wasStaff = false
local lastRequest = -1000
local lastReport

local function askServer()
    local now = GetGameTimer()
    if now - lastRequest < 500 then return end
    lastRequest = now
    TriggerServerEvent('dev_admin:menu')
end

local function openPanel()
    if state then return Screen.open() end
    askServer()
end

RegisterCommand(Config.command, openPanel, false)
TriggerEvent('chat:addSuggestion', '/' .. Config.command, 'Staff: open the panel')

RegisterCommand('dev_admin_open', function()
    if wasStaff then openPanel() end
end, false)
RegisterKeyMapping('dev_admin_open', 'Staff: open the panel', 'keyboard', Config.key)

RegisterCommand('dev_admin_pop', function()
    if state then Screen.point() end
end, false)
RegisterKeyMapping('dev_admin_pop', 'Staff: use the open profile while playing', 'keyboard', 'F7')

local function claim(report)
    local known = lastReport and lastReport.report == report and lastReport or nil
    if known then lastReport = nil end
    Screen.send({ type = 'unalert', id = ('r%d'):format(report) })
    Link.call('report.claim', { id = report }, function(ok, text)
        if not ok then return Screen.alert({ id = 'claimed', kind = 'tool', title = 'The report was not claimed', text = text, seconds = 7 }) end
        if not known or not known.player then
            return Screen.alert({ id = 'claimed', kind = 'tool', title = text, text = 'The player is not on the server, so you stay where you are.', seconds = 7 })
        end
        Link.call('player.live', { id = known.player, action = 'teleport' }, function(moved, answer)
            Screen.alert({ id = 'claimed', kind = 'tool', title = text, text = moved and 'You are next to the player who sent it.' or answer, seconds = 7 })
        end)
    end)
end

RegisterCommand('dev_admin_claim', function()
    if state and lastReport and GetGameTimer() - lastReport.at < 60000 then claim(lastReport.report) end
end, false)
RegisterKeyMapping('dev_admin_claim', 'Staff: claim the newest report and go there', 'keyboard', 'F9')

RegisterNUICallback('claim', function(data, answer)
    answer({})
    if state and type(data) == 'table' and type(data.report) == 'number' then claim(data.report) end
end)

exports('openReports', function()
    if not state then return false end
    Screen.open({ page = 'reports' })
    return true
end)

RegisterNetEvent('dev_admin:notify', UI.notify)

RegisterNetEvent('dev_admin:open', function()
    if state then Screen.open() end
end)

RegisterNetEvent('dev_admin:alert', function(alert)
    if not state or type(alert) ~= 'table' then return end
    if alert.report then lastReport = { report = alert.report, player = alert.player, at = GetGameTimer() } end
    Screen.alert(alert)
end)

RegisterNetEvent('dev_admin:alertOver', function(report)
    if lastReport and lastReport.report == report then lastReport = nil end
    Screen.send({ type = 'unalert', id = ('r%d'):format(report) })
end)

local function leaveStaff()
    Activity.stop()
    Link.set(false)
    Screen.close()
    lastReport = nil
end

RegisterNetEvent('dev_admin:state', function(new, reason)
    local before = state
    state = type(new) == 'table' and new or false
    if not state then return leaveStaff() end

    wasStaff = true
    Link.set(true)
    if state.on then
        Activity.start(state.idle)
        Activity.agree(state.idle)
    else
        Activity.stop()
    end

    if state.on and (reason == 'Automatic' or reason == 'By hand') then
        Screen.alert({ id = 'duty', kind = 'duty', title = 'You\'re on duty', text = ('%s. %s'):format(state.rank, UI.howToOpen()), seconds = 9 })
    elseif not state.on and before and before.on then
        Screen.alert({
            id = 'duty',
            kind = 'duty',
            title = 'You\'re off duty',
            text = state.paused and 'You stay off until you clock on again or rejoin.' or 'Your shift has ended.',
        })
    end
end)

AddEventHandler('onResourceStop', function(name)
    if name ~= GetCurrentResourceName() then return end
    Activity.stop()
    Screen.close()
    Spectate.leave()
    Tools.stop()
    local car = GetVehiclePedIsIn(PlayerPedId(), false)
    if Held.frozen and car ~= 0 then FreezeEntityPosition(car, false) end
    if Body.flying or Body.invisible or Body.safe or Body.watching or Body.frozen then Body.reset() end
    if IsScreenFadedOut() then DoScreenFadeIn(0) end
    World.stop()
end)

CreateThread(function()
    while not NetworkIsSessionStarted() do Wait(500) end
    TriggerServerEvent('dev_admin:ready')
end)

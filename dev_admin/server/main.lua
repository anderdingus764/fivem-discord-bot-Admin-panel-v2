AddEventHandler('playerDropped', function()
    local src = validSource(source)
    if not src then return end
    Duty.forget(src)
    Guard.forget(src)
    Staff.forget(src)
end)

AddEventHandler('dev_discord:started', function()
    if Access.connect() then Duty.pushAll() end
end)

AddEventHandler('onResourceStop', function(name)
    if name ~= 'dev_discord' then return end
    Access.disconnect()
    Duty.lostConnection()
end)

RegisterCommand('dev_admin_report', function(src)
    if src ~= 0 then return end
    CreateThread(SelfCheck.print)
end, true)

local function prepare()
    if Database.ready then return Panel.start() end
    local ok, result = Database.connect()
    if not ok then return false end
    if result > 0 then Log.info(('Database updated, %d %s applied.'):format(result, result == 1 and 'change' or 'changes')) end
    local started, problem = pcall(Protection.start)
    if not started then
        Database.ready, Database.problem = false, tostring(problem)
        return false
    end
    return Panel.start()
end

CreateThread(function()
    if Access.connect() then Duty.pushAll() end

    People.fill()
    prepare()

    for _ = 1, 40 do
        local asked, status = Access.ask('getStatus')
        if not asked or type(status) ~= 'table' or status.discord == 'off' or (status.ready and status.discord == 'online') then break end
        Wait(1000)
    end
    SelfCheck.print()

    while not Database.ready or not People.ready do
        Wait(60000)
        if prepare() then Log.info('The database is connected now.') end
    end
end)

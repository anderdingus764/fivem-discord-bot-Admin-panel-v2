Duty = {}

local informed = {}
local idleSince = {}

local function describe(access)
    local duty = access.duty or {}
    return {
        rank = access.rankName,
        emergency = access.emergency == true,
        on = duty.on == true,
        automatic = duty.automatic == true,
        idle = duty.idle == true,
        paused = duty.paused == true,
    }
end

function Duty.push(src, reason)
    local access, message = Access.staff(src)
    if access then
        informed[src] = true
        Guard.staffSeen[src] = true
        TriggerClientEvent('dev_admin:state', src, describe(access), reason)
    elseif informed[src] then
        informed[src] = nil
        TriggerClientEvent('dev_admin:state', src, false, nil)
        if not Access.connected then notify(src, 'Staff tools are off', message, 'warning') end
    end
end

function Duty.pushAll()
    for _, id in ipairs(GetPlayers()) do
        local src = validSource(id)
        if src then
            if idleSince[src] then Access.ask('setIdle', src, true, (os.time() - idleSince[src]) * 1000) end
            Duty.push(src)
        end
    end
end

function Duty.lostConnection()
    for src in pairs(informed) do Duty.push(src) end
end

function Duty.forget(src)
    informed[src], idleSince[src] = nil, nil
end

function Duty.count()
    local n = { staff = 0, on = 0, idle = 0, paused = 0 }
    for _, id in ipairs(GetPlayers()) do
        local access = Access.staff(validSource(id))
        if access then
            local duty = access.duty or {}
            n.staff = n.staff + 1
            if duty.on then n.on = n.on + 1 end
            if duty.idle then n.idle = n.idle + 1 end
            if duty.paused then n.paused = n.paused + 1 end
        end
    end
    return n
end

AddEventHandler('dev_discord:dutyChanged', function(player, change)
    local src = validSource(player)
    if not src or type(change) ~= 'table' then return end
    if not change.on then idleSince[src] = nil end
    Duty.push(src, change.reason)
end)

AddEventHandler('dev_discord:permissionsChanged', function(player)
    local src = validSource(player)
    if src then Duty.push(src) end
end)

Guard.on('dev_admin:ready', { limit = 4, seconds = 60 }, function(src)
    Duty.push(src)
end)

Guard.on('dev_admin:activity', { limit = 12, seconds = 60, types = { 'boolean', 'number' }, staff = true }, function(src, idle, seconds)
    local access = Access.staff(src)
    if not access or not access.duty or not access.duty.on then return end
    if seconds ~= seconds or seconds < 0 or seconds > 3600 then return Guard.forged(src, 'dev_admin:activity', 'an impossible time') end
    seconds = math.floor(seconds)
    idleSince[src] = idle and os.time() - seconds or nil
    Access.ask('setIdle', src, idle, seconds * 1000)
end)

Guard.on('dev_admin:menu', { limit = 10, seconds = 15 }, function(src)
    local access, message = Access.staff(src)
    if not access then return notify(src, 'Staff panel', message, 'error') end
    Duty.push(src)
    TriggerClientEvent('dev_admin:open', src)
end)

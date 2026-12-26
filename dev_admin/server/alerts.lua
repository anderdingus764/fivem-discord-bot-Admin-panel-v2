Alerts = {}

local PER_MINUTE = 8
local windowFrom, sent, skipped = -60000, 0, 0

local function toStaff(title, message, kind)
    for _, id in ipairs(GetPlayers()) do
        local src = validSource(id)
        local access = src and Access.staff(src)
        if access and (access.emergency or (access.duty and access.duty.on)) and Access.can(src, 'protection.view') then notify(src, title, message, kind) end
    end
end

function Alerts.staff(title, message, kind)
    local time = GetGameTimer()
    if time - windowFrom >= 60000 then windowFrom, sent, skipped = time, 0, 0 end
    sent = sent + 1
    if sent <= PER_MINUTE then return toStaff(title, message, kind) end
    skipped = skipped + 1
    if skipped == 1 then
        SetTimeout(math.max(1000, windowFrom + 60000 - time), function()
            toStaff('Ban protection', ('%d more alerts in the last minute. They are all in the punishment log.'):format(skipped), 'warning')
        end)
    end
end

function Alerts.log(channel, entry)
    entry.channel = channel
    entry.actor = entry.actor or 'Ban protection'
    Access.ask('log', entry)
end

function Alerts.owners(action, reason)
    Alerts.log('admin_log', { action = action, reason = reason, level = 'warn', alertOwners = true })
    Database.record({ actor = { id = 'system', name = 'dev_admin' }, action = action, reason = reason })
end

Guard = { staffSeen = {} }

local counters = {}
local reported = {}

function Guard.forged(src, event, why)
    local now = GetGameTimer()
    if reported[src] and now - reported[src] < 300000 then return end
    reported[src] = now
    Log.warn(('A game client sent something the staff menu never sends: %s, %s.'):format(event, why))
    Database.record({ actor = src, action = 'Forged game event', result = 'refused', reason = ('%s: %s'):format(event, why) })
    Access.ask('log', {
        channel = 'admin_log',
        action = 'Forged game event',
        actor = src,
        reason = ('%s: %s. Nothing happened, but this player may use a modified game.'):format(event, why),
        level = 'warn',
        alertOwners = true,
    })
end

function Guard.tooOften(src, event, limit, window)
    local key = ('%s:%s'):format(src, event)
    local now = GetGameTimer()
    local c = counters[key]
    if not c or now - c.from >= window then
        c = { from = now, count = 0 }
        counters[key] = c
    end
    c.count = c.count + 1
    if c.count == limit * 20 then Guard.forged(src, event, 'sent far too often') end
    return c.count > limit
end

function Guard.on(event, options, handler)
    RegisterNetEvent(event, function(...)
        local src = validSource(source)
        if not src or Guard.tooOften(src, event, options.limit, options.seconds * 1000) then return end
        local args = table.pack(...)
        local types = options.types or {}
        local fits = args.n <= #types
        for i, wanted in ipairs(types) do
            if type(args[i]) ~= wanted then fits = false end
        end
        if not fits then return Guard.forged(src, event, 'wrong data') end
        if options.staff and not Guard.staffSeen[src] and not Access.staff(src) then
            if Access.connected then Guard.forged(src, event, 'not a staff member') end
            return
        end
        handler(src, table.unpack(args, 1, args.n))
    end)
end

function Guard.forget(src)
    Guard.staffSeen[src], reported[src] = nil, nil
    local prefix = ('%d:'):format(src)
    for key in pairs(counters) do
        if key:sub(1, #prefix) == prefix then counters[key] = nil end
    end
end

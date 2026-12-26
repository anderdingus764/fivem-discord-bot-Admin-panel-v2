Tools = { list = {} }

local NEEDS = {
    noclip = 'staff.noclip', invisible = 'staff.invisible', godmode = 'staff.godmode', names = 'staff.names', blips = 'staff.blips',
    coords = 'staff.coordinates', inspect = 'staff.inspect',
}
local ORDER = { 'noclip', 'invisible', 'godmode', 'names', 'blips', 'coords', 'inspect' }
local NAMES = { noclip = 'noclip', invisible = 'invisibility', godmode = 'god mode', names = 'player names', blips = 'players on the map', coords = 'the coordinates', inspect = 'the inspector' }
local LOUD = { noclip = true, invisible = true, godmode = true }

local function of(src)
    local state = Tools.list[src]
    if not state then
        state = { on = {}, speed = 2 }
        Tools.list[src] = state
    end
    return state
end

function Tools.value(src)
    local state, on = Tools.list[src] or { on = {}, speed = 2 }, {}
    for _, tool in ipairs(ORDER) do
        if state.on[tool] then on[#on + 1] = tool end
    end
    return on, state.speed
end

function Tools.push(src)
    local on, speed = Tools.value(src)
    TriggerClientEvent('dev_admin:tools', src, on, speed)
    Live.touch('session', src)
end

function Tools.off(src)
    local state = Tools.list[src]
    if not state or not next(state.on) then return false end
    state.on = {}
    Tools.push(src)
    return true
end

function Tools.review(src)
    local state = Tools.list[src]
    if not state then return end
    local changed = false
    for tool in pairs(state.on) do
        if not Access.can(src, NEEDS[tool]) then
            state.on[tool] = nil
            changed = true
        end
    end
    if changed then Tools.push(src) end
end

function Tools.land(src)
    local state = Tools.list[src]
    if not state or not state.on.noclip then return end
    state.on.noclip = nil
    Tools.push(src)
end

function Tools.forget(src)
    Tools.list[src] = nil
end

Panel.calls['tool.set'] = {
    permission = { 'staff.noclip', 'staff.invisible', 'staff.godmode', 'staff.names', 'staff.blips', 'staff.coordinates', 'staff.inspect' },
    safe = function(args) return not args.on end,
    fields = { tool = 'word', on = 'boolean' },
    limit = 40,
    run = function(src, args, access)
        local need = NEEDS[args.tool]
        if not need then
            Guard.forged(src, 'tool.set', 'an unknown tool')
            return nil, 'This tool does not exist.'
        end
        if args.on and not Access.can(src, need) then return nil, 'Your role does not allow this.', 'denied' end
        if args.on and args.tool == 'noclip' and Spectate.active[src] then return nil, 'Stop spectating first.' end
        local state = of(src)
        state.on[args.tool] = args.on or nil
        Tools.push(src)
        if LOUD[args.tool] then
            Panel.record(src, access, { kind = 'server', did = ('turned %s %s'):format(args.on and 'on' or 'off', NAMES[args.tool]), title = ('Turned %s %s'):format(args.on and 'on' or 'off', NAMES[args.tool]) })
        end
        return args.on and 'It is on.' or 'It is off.'
    end,
}

Panel.calls['tool.speed'] = {
    permission = 'staff.noclip',
    fields = { speed = 'number' },
    limit = 60,
    run = function(src, args)
        if args.speed < 1 or args.speed > 5 then return nil, 'The speed goes from 1 to 5.' end
        of(src).speed = args.speed
        Tools.push(src)
        return 'Changed.'
    end,
}

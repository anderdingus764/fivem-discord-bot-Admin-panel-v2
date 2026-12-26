Access = {
    connected = false,
    offline = nil,
    registration = nil,
    problem = nil,
}

local WHY = {
    stopped = 'The staff system is not running, so staff tools are off until it is back.',
    starting = 'The staff system is still starting. Try again in a moment.',
    unsure = 'Discord has not confirmed your role recently, so staff tools are off for now.',
    unlinked = 'Staff access needs a linked Discord account.',
    none = 'This is for staff only.',
}
Access.offline = WHY.starting

function Access.ask(name, ...)
    if not isStarted('dev_discord') then return false, 'dev_discord is not running' end
    return pcall(function(...) return exports.dev_discord[name](nil, ...) end, ...)
end

function Access.request(name, reply, ...)
    local open = true
    local function finish(ok, value)
        if not open then return end
        open = false
        reply(ok, value)
    end
    local args = table.pack(...)
    args[args.n + 1] = function(answer)
        if type(answer) ~= 'table' then return finish(false, 'The staff system gave no usable answer.') end
        finish(answer.ok == true, answer.ok and answer.data or answer.message)
    end
    SetTimeout(20000, function() finish(false, 'The staff system did not answer. Please try again.') end)
    local ok, problem = Access.ask(name, table.unpack(args, 1, args.n + 1))
    if not ok then
        Log.warn(('%s failed: %s'):format(name, problem))
        finish(false, WHY.stopped)
    end
end

function Access.connect()
    Access.connected, Access.offline = false, WHY.starting
    local ok, status = Access.ask('getStatus')
    if not ok or type(status) ~= 'table' then
        Access.problem = status
        return false
    end
    local list = {}
    for i, p in ipairs(Permissions) do list[i] = { name = 'dev_admin.' .. p.name, rank = p.rank } end
    local registered, answer = Access.ask('registerPermissions', list)
    if not registered or type(answer) ~= 'table' then
        Access.problem = answer
        return false
    end
    Access.registration, Access.problem = answer, nil
    Access.connected = status.ready == true
    return Access.connected
end

function Access.disconnect()
    Access.connected, Access.offline = false, WHY.stopped
end

function Access.staff(src)
    if not isStarted('dev_discord') then return nil, WHY.stopped end
    if not Access.connected then return nil, Access.offline end
    local ok, access = Access.ask('getAccess', src)
    if not ok or type(access) ~= 'table' then return nil, ok and WHY.none or WHY.stopped end
    if not access.ready or access.certainty == 'starting' then return nil, WHY.starting end
    if not access.emergency then
        if access.certainty == 'unsure' then return nil, WHY.unsure end
        if access.certainty == 'unlinked' then return nil, WHY.unlinked end
        if access.certainty ~= 'confirmed' and access.certainty ~= 'recent' then return nil, WHY.none end
    end
    if type(access.level) ~= 'number' or access.level < 1 then return nil, WHY.none end
    return access
end

function Access.can(src, permission)
    local ok, answer = Access.ask('hasPermission', src, 'dev_admin.' .. permission)
    return ok and answer == true
end

function Access.level(src)
    local ok, access = Access.ask('getAccess', src)
    if not ok then return 0, false end
    if type(access) ~= 'table' then return 0, true end
    if not access.emergency and (not access.ready or access.certainty == 'starting' or access.certainty == 'unsure') then return 0, false end
    return type(access.level) == 'number' and access.level or 0, true
end

function Access.tools(src)
    local groups, byName = {}, {}
    for _, p in ipairs(Permissions) do
        local ok, allowed = Access.ask('hasPermission', src, 'dev_admin.' .. p.name)
        if ok and allowed == true then
            local group = byName[p.group]
            if not group then
                group = { group = p.group, labels = {} }
                byName[p.group] = group
                groups[#groups + 1] = group
            end
            group.labels[#group.labels + 1] = p.label
        end
    end
    return groups
end

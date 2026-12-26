Resources = {}

local CORE = { oxmysql = true, ox_lib = true, ox_core = true, ox_inventory = true, dev_discord = true, [RESOURCE] = true }
local SYSTEM = { chat = true, spawnmanager = true, mapmanager = true, sessionmanager = true, hardcap = true, monitor = true, webpack = true, yarn = true, _cfx_internal = true }
local LATE = 4500

local function needs(name)
    local list, seen = {}, {}
    for _, key in ipairs({ 'dependency', 'dependencie' }) do
        for i = 0, (GetNumResourceMetadata(name, key) or 0) - 1 do
            local other = GetResourceMetadata(name, key, i)
            if type(other) == 'string' and other ~= '' and other:sub(1, 1) ~= '/' and not seen[other] then
                seen[other] = true
                list[#list + 1] = other
            end
        end
    end
    return list
end

local function graph()
    local names, uses = {}, {}
    for i = 0, GetNumResources() - 1 do
        local name = GetResourceByFindIndex(i)
        if name then
            names[#names + 1] = name
            uses[name] = needs(name)
        end
    end
    table.sort(names, function(a, b) return a:lower() < b:lower() end)
    return names, uses
end

local function dependents(name, names, uses)
    local found, list, queue = { [name] = true }, {}, { name }
    while #queue > 0 do
        local current = table.remove(queue, 1)
        for _, other in ipairs(names) do
            if not found[other] and isStarted(other) then
                for _, needed in ipairs(uses[other]) do
                    if needed == current then
                        found[other] = true
                        list[#list + 1], queue[#queue + 1] = other, other
                        break
                    end
                end
            end
        end
    end
    return list
end

local function protected(uses)
    local why, queue = {}, {}
    for name in pairs(CORE) do
        why[name] = name == RESOURCE and 'This panel runs in it.' or 'The panel and your server need this to run.'
        queue[#queue + 1] = name
    end
    while #queue > 0 do
        local current = table.remove(queue)
        for _, other in ipairs(uses[current] or {}) do
            if not why[other] then
                why[other] = ('%s needs it.'):format(current)
                queue[#queue + 1] = other
            end
        end
    end
    for name in pairs(SYSTEM) do why[name] = why[name] or 'The game server itself needs it.' end
    return why
end

Panel.topics.resources = {
    permission = 'resources.view',
    every = 5,
    run = function()
        local names, uses = graph()
        local why, list = protected(uses), {}
        for _, name in ipairs(names) do
            if name:sub(1, 1) ~= '_' then
                list[#list + 1] = {
                    name = name, state = GetResourceState(name), version = cleanText(GetResourceMetadata(name, 'version', 0) or '', 20),
                    about = cleanText(GetResourceMetadata(name, 'description', 0) or '', 140), locked = why[name], neededBy = dependents(name, names, uses),
                }
            end
        end
        return list
    end,
}

local function start(name)
    if isStarted(name) then return true end
    StartResource(name)
    return Panel.waitFor(LATE, function() return isStarted(name) end)
end

Panel.calls['resource.do'] = {
    permission = 'resources.control',
    fields = { name = 'word', action = 'word' },
    limit = 6,
    run = function(src, args, access)
        local names, uses = graph()
        if not uses[args.name] then return nil, 'This resource does not exist.', 'gone' end
        local locked = protected(uses)[args.name]
        if locked then return nil, ('%s can\'t be changed here. %s'):format(args.name, locked), 'denied' end
        local name, before = args.name, GetResourceState(args.name)
        local also = dependents(name, names, uses)
        for _, other in ipairs(also) do
            if protected(uses)[other] then return nil, ('%s needs it, so it can\'t be changed here.'):format(other), 'denied' end
        end
        local did, failed = nil, {}
        if args.action == 'start' then
            if before == 'started' then return nil, ('%s is already running.'):format(name) end
            if not start(name) then return nil, ('%s did not start. The console says why.'):format(name) end
            did = 'started'
        elseif args.action == 'stop' or args.action == 'restart' then
            if before ~= 'started' then return nil, ('%s is not running.'):format(name) end
            for i = #also, 1, -1 do
                if isStarted(also[i]) then StopResource(also[i]) end
            end
            StopResource(name)
            if not Panel.waitFor(LATE, function() return not isStarted(name) end) then return nil, ('%s did not stop. The console says why.'):format(name) end
            did = 'stopped'
            if args.action == 'restart' then
                Wait(250)
                if not start(name) then failed[1] = name end
                for _, other in ipairs(also) do
                    if not start(other) then failed[#failed + 1] = other end
                end
                did = 'restarted'
            end
        else
            Guard.forged(src, 'resource.do', 'an unknown action')
            return nil, 'This request was not valid.'
        end
        Panel.record(src, access, {
            kind = 'server', did = did, target = name, title = ('Resource %s'):format(did), result = #failed > 0 and 'failed' or 'done', before = before, after = GetResourceState(name),
            reason = #also > 0 and ('Together with %s'):format(table.concat(also, ', ')) or nil, level = did ~= 'started' and 'warn' or nil,
        })
        if #failed > 0 then return nil, ('%s did not come back. The console says why.'):format(table.concat(failed, ', ')) end
        return ('%s was %s.'):format(name, did)
    end,
}

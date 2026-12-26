local functions, nextFunction = {}, 0

local function encode(value)
    local kind = type(value)
    if kind == 'nil' then return 'null' end
    if kind == 'boolean' then return tostring(value) end
    if kind == 'number' then
        assert(value == value and value ~= math.huge and value ~= -math.huge, 'not a normal number')
        return math.type(value) == 'integer' and ('%d'):format(value) or ('%.17g'):format(value)
    end
    if kind == 'string' then
        return '"' .. value:gsub('[%c"\\]', function(c) return ('\\u%04x'):format(c:byte()) end) .. '"'
    end
    if kind == 'function' then
        nextFunction = nextFunction + 1
        functions[nextFunction] = value
        return ('{"__fn":%d}'):format(nextFunction)
    end
    assert(kind == 'table', 'cannot send a ' .. kind)
    local parts = {}
    if #value > 0 or next(value) == nil then
        for i = 1, #value do parts[i] = encode(value[i]) end
        return '[' .. table.concat(parts, ',') .. ']'
    end
    for k, v in pairs(value) do parts[#parts + 1] = encode(tostring(k)) .. ':' .. encode(v) end
    return '{' .. table.concat(parts, ',') .. '}'
end

local function encodeAll(...)
    local args, parts = table.pack(...), {}
    for i = 1, args.n do parts[i] = encode(args[i]) end
    return '[' .. table.concat(parts, ',') .. ']'
end

local function decode(literal)
    return assert(load('return ' .. literal))()
end

local sleeping = {}

local function step(co, ...)
    local ok, wanted = coroutine.resume(co, ...)
    if not ok then return __native('print', encodeAll('SCRIPT ERROR ' .. debug.traceback(co, tostring(wanted)))) end
    if coroutine.status(co) == 'dead' then return end
    if type(wanted) == 'table' then
        wanted.waiting = co
    else
        sleeping[#sleeping + 1] = { co = co, at = __now() + wanted }
    end
end

function CreateThread(fn) sleeping[#sleeping + 1] = { co = coroutine.create(fn), at = 0 } end
function Wait(ms) coroutine.yield(ms or 0) end
function SetTimeout(ms, fn) sleeping[#sleeping + 1] = { co = coroutine.create(fn), at = __now() + ms } end

function __tick()
    local now, due, rest = __now(), {}, {}
    for _, t in ipairs(sleeping) do
        if t.at <= now then due[#due + 1] = t else rest[#rest + 1] = t end
    end
    sleeping = rest
    for _, t in ipairs(due) do step(t.co) end
end

promise = {}
promise.__index = promise
function promise.new() return setmetatable({ state = 0 }, promise) end
local function settle(p, state, value)
    if p.state ~= 0 then return end
    p.state, p.value = state, value
    if p.waiting then
        local co = p.waiting
        p.waiting = nil
        step(co)
    end
end
function promise:resolve(value) settle(self, 3, value) end
function promise:reject(value) settle(self, 4, value) end

Citizen = { CreateThread = CreateThread, Wait = Wait, SetTimeout = SetTimeout }
function Citizen.Await(p)
    assert(coroutine.isyieldable(), 'Current execution context is not in the scheduler')
    if p.state == 0 then coroutine.yield(p) end
    if p.state == 4 then error(p.value, 2) end
    return p.value
end

local handlers, safe = {}, {}

function AddEventHandler(name, fn)
    handlers[name] = handlers[name] or {}
    table.insert(handlers[name], fn)
end
function RegisterNetEvent(name, fn)
    safe[name] = true
    if fn then AddEventHandler(name, fn) end
end

function __deliver(name, literal, from)
    if not handlers[name] then return end
    if from ~= nil and not safe[name] and not name:match('^player') then
        return __native('print', encodeAll(('event %s was not safe for net'):format(name)))
    end
    local args = decode(literal)
    for _, fn in ipairs(handlers[name]) do
        source = from or ''
        step(coroutine.create(fn), table.unpack(args, 1, args.n))
        source = nil
    end
end

function TriggerEvent(name, ...) __native('TriggerEvent', encodeAll(name, ...)) end

function __invoke(id, literal)
    local args = decode(literal)
    step(coroutine.create(functions[id]), table.unpack(args, 1, args.n))
end

local own = {}
function __own(name, ...) return own[name](...) end

exports = setmetatable({}, {
    __call = function(_, name, fn) own[name] = fn end,
    __index = function(_, resource)
        return setmetatable({}, {
            __index = function(_, name)
                if not __hasExport(resource, name) then error(('No such export %s in resource %s'):format(name, resource), 2) end
                return function(_, ...)
                    local answer = decode(__export(resource, name, encodeAll(...)))
                    if answer.failure then error(answer.failure, 2) end
                    return table.unpack(answer, 1, answer.n)
                end
            end,
        })
    end,
})

function print(...)
    local parts = table.pack(...)
    for i = 1, parts.n do parts[i] = tostring(parts[i]) end
    __native('print', encodeAll(table.concat(parts, '\t')))
end

json = {
    encode = function(value) return decode(__native('jsonEncode', encodeAll(value)))[1] end,
    decode = function(text) return decode(__native('jsonDecode', encodeAll(text)))[1] end,
}

function __connect(src, name, number)
    local function tell(what) return function(...) __native('deferral', encodeAll(number, what, ...)) end end
    local deferrals = { defer = tell('defer'), update = tell('update'), done = tell('done') }
    for _, fn in ipairs(handlers.playerConnecting or {}) do
        source = src
        step(coroutine.create(fn), name, function() end, deferrals)
        source = nil
    end
end

function __ask(number, fn, ...)
    local args = table.pack(...)
    CreateThread(function() __native('testAnswer', encodeAll(number, fn(table.unpack(args, 1, args.n)))) end)
end

GlobalState = setmetatable({}, {
    __index = function(_, key) return decode(__native('stateGet', encodeAll(key)))[1] end,
    __newindex = function(_, key, value) __native('stateSet', encodeAll(key, value)) end,
})
function Player(src)
    return { state = setmetatable({}, { __index = function(_, key) return decode(__native('playerState', encodeAll(src, key)))[1] end }) }
end

local bags = {}
function AddStateBagChangeHandler(key, bag, fn)
    assert(bag == 'global')
    bags[#bags + 1] = { key = key, fn = fn }
end
function __state(key)
    local value = GlobalState[key]
    for _, entry in ipairs(bags) do
        if entry.key == key then step(coroutine.create(entry.fn), 'global', key, value, 0, false) end
    end
end

local pages = {}
function RegisterNUICallback(name, fn) pages[name] = fn end
function __nui(name, literal)
    assert(pages[name], 'the page called something that does not exist: ' .. name)
    local answered = 0
    step(coroutine.create(pages[name]), decode(literal), function() answered = answered + 1 end)
    if answered ~= 1 then __native('print', encodeAll(('SCRIPT ERROR the page got %d answers to %s'):format(answered, name))) end
end

local commands = {}
function RegisterCommand(name, fn, restricted)
    commands[name] = fn
    __native('RegisterCommand', encodeAll(name, restricted))
end
function __command(name, src, ...) step(coroutine.create(commands[name]), src, { ... }, name) end

function joaat(text)
    local hash = 0
    for i = 1, #text do
        hash = (hash + text:lower():byte(i)) & 0xffffffff
        hash = (hash + (hash << 10)) & 0xffffffff
        hash = hash ~ (hash >> 6)
    end
    hash = (hash + (hash << 3)) & 0xffffffff
    hash = hash ~ (hash >> 11)
    return (hash + (hash << 15)) & 0xffffffff
end

if __side == 'server' then
    os = { time = function() return __now(true) // 1000 end }
else
    os = nil
end
io, require, dofile, loadfile, package = nil, nil, nil, nil, nil

setmetatable(_G, {
    __index = function(_, name)
        if type(name) == 'string' and name:match('^[A-Z][a-z]+[A-Z]') then
            return function(...)
                local answer = decode(__native(name, encodeAll(...)))
                return table.unpack(answer, 1, answer.n)
            end
        end
        return nil
    end,
})

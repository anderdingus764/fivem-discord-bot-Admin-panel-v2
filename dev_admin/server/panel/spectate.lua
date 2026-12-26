Spectate = { active = {}, owed = {} }

local running = false
local retrying = {}

local function key(src)
    local person = People.online[src]
    return ('spectate:%s'):format(person and person.account ~= '' and person.account or playerIdentity(src))
end

local function remember(src, home)
    SetResourceKvp(key(src), json.encode({ x = home.x, y = home.y, z = home.z, h = home.h, bucket = home.bucket, air = home.air, at = os.time() }))
end

local function screen(person)
    local at, ped = Panel.point(person.src)
    if not at then return nil end
    local health, armour = Moves.health(person.src)
    local car = GetVehiclePedIsIn(ped, false)
    return {
        id = person.src, name = person.name, character = person.character, health = Moves.dead(person.src) and 0 or health, armour = armour,
        ping = GetPlayerPing(tostring(person.src)), at = { x = at.x, y = at.y, z = at.z }, vehicle = car and car ~= 0 and Cars.label(car) or nil,
    }
end

local function goHome(src, home, limit)
    if GetPlayerRoutingBucket(tostring(src)) ~= home.bucket then SetPlayerRoutingBucket(tostring(src), home.bucket) end
    local ok = Moves.ask(src, 'unwatch', { x = home.x, y = home.y, z = home.z, h = home.h, air = home.air == true }, limit)
    return ok and Panel.waitFor(2500, function()
        local at = Panel.point(src)
        return at ~= nil and math.sqrt((at.x - home.x) ^ 2 + (at.y - home.y) ^ 2) < 15
    end)
end

local function settled(src)
    Spectate.owed[src] = nil
    DeleteResourceKvp(key(src))
end

local function keepTrying(src)
    if retrying[src] then return end
    retrying[src] = true
    CreateThread(function()
        for _ = 1, 6 do
            Wait(4000)
            local home = Spectate.owed[src]
            if not home or Spectate.active[src] or not GetPlayerName(tostring(src)) then break end
            if goHome(src, home, 6000) then
                settled(src)
                notify(src, 'Spectate', 'You are back where you were.', 'inform')
                break
            end
        end
        retrying[src] = nil
    end)
end

function Spectate.stop(src, why)
    local spec = Spectate.active[src]
    if not spec then return true end
    Spectate.active[src] = nil
    Live.touch('session', src)
    Live.touch('player', src)
    if not GetPlayerName(tostring(src)) then return true end
    local back = goHome(src, spec.home, 5000)
    if Spectate.active[src] then return true end
    if back then settled(src) else keepTrying(src) end
    if why then notify(src, 'Spectate', back and ('%s You are back where you were.'):format(why) or ('%s Your old position is saved and is being tried again.'):format(why), back and 'inform' or 'warning') end
    return back
end

local function loop()
    if running then return end
    running = true
    CreateThread(function()
        while next(Spectate.active) do
            local list = {}
            for src, spec in pairs(Spectate.active) do list[#list + 1] = { src = src, spec = spec } end
            for _, entry in ipairs(list) do
                local src, spec = entry.src, entry.spec
                local person = People.online[spec.target]
                if Spectate.active[src] == spec then
                    if not person then
                        CreateThread(function() Spectate.stop(src, ('%s left the server.'):format(spec.name)) end)
                    else
                        local seen = screen(person)
                        local bucket = GetPlayerRoutingBucket(tostring(spec.target))
                        if GetPlayerRoutingBucket(tostring(src)) ~= bucket then SetPlayerRoutingBucket(tostring(src), bucket) end
                        if seen then TriggerClientEvent('dev_admin:watching', src, seen) end
                    end
                end
            end
            Wait(1000)
        end
        running = false
    end)
end

function Spectate.start(src, person)
    local seen = screen(person)
    if not seen then return nil, ('%s is still loading in. Try again in a moment.'):format(person.name) end
    local theirs = Spectate.active[person.src]
    if theirs and theirs.target == src then return nil, ('%s is spectating you right now.'):format(person.name) end
    local spec = Spectate.active[src]
    local home = spec and spec.home or Spectate.owed[src]
    if not home then
        home = Panel.point(src)
        if not home then return nil, 'Your character is not ready yet. Try again in a moment.' end
        home.air = Moves.air(src)
        remember(src, home)
    end
    Tools.land(src)
    Spectate.owed[src] = home
    spec = { home = home, target = person.src, name = person.name }
    Spectate.active[src] = spec
    local bucket = GetPlayerRoutingBucket(tostring(person.src))
    if GetPlayerRoutingBucket(tostring(src)) ~= bucket then SetPlayerRoutingBucket(tostring(src), bucket) end
    if not Moves.ask(src, 'watch', seen, 7000) then
        if Spectate.active[src] == spec then Spectate.stop(src) end
        return nil, ('Your game could not show %s, so you are being sent back to where you were.'):format(person.name)
    end
    if Spectate.active[src] ~= spec then return nil, 'Spectating was stopped.' end
    TriggerClientEvent('dev_admin:watching', src, seen)
    Live.touch('session', src)
    Live.touch('player', src)
    loop()
    return true
end

function Spectate.forget(src)
    Spectate.active[src], Spectate.owed[src] = nil, nil
end

function Spectate.next(src, step)
    local spec, ids = Spectate.active[src], {}
    for id in pairs(People.online) do
        if id ~= src then ids[#ids + 1] = id end
    end
    table.sort(ids)
    for i, id in ipairs(ids) do
        if id == spec.target then return People.online[ids[(i - 1 + step) % #ids + 1]] end
    end
    return People.online[ids[1]]
end

Panel.calls['spectate.step'] = {
    permission = 'players.spectate',
    again = true,
    safe = function(args) return args.step == 0 end,
    fields = { step = 'number' },
    limit = 20,
    run = function(src, args, access)
        if not Spectate.active[src] then return nil, 'You are not spectating anybody.' end
        if args.step == 0 then
            if not Spectate.stop(src) then return nil, 'Your game did not answer. Your old position is saved and is being tried again.' end
            return 'You are back where you were.'
        end
        if args.step ~= 1 and args.step ~= -1 then return nil, 'This request was not valid.' end
        local person = Spectate.next(src, args.step)
        if not person or person.src == Spectate.active[src].target then return nil, 'Nobody else is on the server.' end
        local ok, problem = Spectate.start(src, person)
        if not ok then return nil, problem end
        Panel.record(src, access, { kind = 'players', did = 'spectated', person = person, title = 'Spectated a player' })
        return ('You are spectating %s.'):format(person.name)
    end,
}

function Spectate.repair(src)
    if Spectate.active[src] or Spectate.owed[src] then return end
    local saved = GetResourceKvpString(key(src))
    if not saved then return end
    local ok, home = pcall(json.decode, saved)
    if not ok or type(home) ~= 'table' or type(home.x) ~= 'number' or type(home.y) ~= 'number' or type(home.z) ~= 'number' or os.time() - (tonumber(home.at) or 0) > 86400 then
        DeleteResourceKvp(key(src))
        return
    end
    home.bucket, home.h = math.floor(tonumber(home.bucket) or 0), tonumber(home.h) or 0.0
    local at = Panel.point(src)
    if at and at.bucket == home.bucket and Panel.apart(at, home) < 5 then return settled(src) end
    Spectate.owed[src] = home
    keepTrying(src)
end

function Spectate.stopAll()
    for src, spec in pairs(Spectate.active) do
        local home = spec.home
        SetPlayerRoutingBucket(tostring(src), home.bucket)
        TriggerClientEvent('dev_admin:do', src, 0, 'unwatch', { x = home.x, y = home.y, z = home.z, h = home.h, air = home.air == true })
    end
end

AddEventHandler('ox:playerLoaded', function(player)
    local src = validSource(player)
    if src then Spectate.repair(src) end
end)

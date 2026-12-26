Moves = { frozen = {}, back = {} }

local number, waiting = 0, {}

local function settle(id, ok, data)
    local ask = waiting[id]
    if not ask then return end
    waiting[id] = nil
    ask.answer:resolve({ ok = ok, data = data })
end

function Moves.ask(src, what, args, limit)
    number = number + 1
    local id = number
    local ask = { src = src, answer = promise.new() }
    waiting[id] = ask
    TriggerClientEvent('dev_admin:do', src, id, what, args or {})
    SetTimeout(limit or 6000, function() settle(id, false, {}) end)
    local result = Citizen.Await(ask.answer)
    return result.ok, result.data
end

Guard.on('dev_admin:done', { limit = 60, seconds = 10, types = { 'number', 'boolean', 'table' } }, function(src, id, ok, data)
    local ask = Panel.whole(id) and waiting[id] or nil
    if ask and ask.src == src then return settle(id, ok, data) end
    if not Panel.whole(id) or id > number or id < 1 or ask then Guard.forged(src, 'dev_admin:done', 'an answer nobody asked for') end
end)

function Moves.left(src)
    for id, ask in pairs(waiting) do
        if ask.src == src then settle(id, false, {}) end
    end
end

function Moves.put(src, to, how)
    local bucket = GetPlayerRoutingBucket(tostring(src))
    if bucket ~= to.bucket then SetPlayerRoutingBucket(tostring(src), to.bucket) end
    local ok = Moves.ask(src, 'go', { x = to.x, y = to.y, z = to.z, h = to.h, exact = how == 'exact', air = to.air == true }, 8000)
    local arrived = ok and Panel.waitFor(2500, function()
        local at = Panel.point(src)
        return at ~= nil and math.sqrt((at.x - to.x) ^ 2 + (at.y - to.y) ^ 2) < 25
    end)
    if not arrived and bucket ~= to.bucket and GetPlayerName(tostring(src)) then
        local at = Panel.point(src)
        if not at or math.sqrt((at.x - to.x) ^ 2 + (at.y - to.y) ^ 2) >= 25 then SetPlayerRoutingBucket(tostring(src), bucket) end
    end
    return arrived
end

function Moves.air(src)
    local tools = Tools.list[src]
    if tools and tools.on.noclip then return true end
    local ped = GetPlayerPed(tostring(src))
    local car = ped and ped ~= 0 and DoesEntityExist(ped) and GetVehiclePedIsIn(ped, false) or 0
    if car == 0 or not DoesEntityExist(car) then return false end
    local kind = GetVehicleType(car)
    return kind == 'heli' or kind == 'plane'
end

local function noAnswer(name)
    return ('%s\'s game did not answer. Check where they are before you try again.'):format(name)
end

function Moves.dead(src)
    local ok, state = pcall(function() return Player(src).state.isDead end)
    if ok and state then return true end
    local ped = GetPlayerPed(tostring(src))
    return ped ~= 0 and DoesEntityExist(ped) and GetEntityHealth(ped) <= 0
end

function Moves.health(src)
    local ped = GetPlayerPed(tostring(src))
    if not ped or ped == 0 or not DoesEntityExist(ped) then return 0, 0 end
    local most = GetEntityMaxHealth(ped)
    if most <= 100 then most = 200 end
    local health = math.max(0, math.min(100, math.floor((GetEntityHealth(ped) - 100) / (most - 100) * 100 + 0.5)))
    return health, math.max(0, math.min(100, GetPedArmour(ped)))
end

function Moves.reviveProblem()
    if not isStarted('ox_core') then return 'ox_core is not running.' end
    if GetConvarInt('ox:deathSystem', 1) ~= 0 then
        return 'ox_core has its own death system on. It wakes players up at the hospital by itself and cannot be interrupted.'
    end
    return nil
end

local DO = {}

function DO.teleport(src, access, person)
    local to = Panel.point(person.src)
    if not to then return nil, ('%s is still loading in. Try again in a moment.'):format(person.name) end
    to.air = Moves.air(person.src)
    Spectate.stop(src)
    if not Moves.put(src, to) then return nil, 'Your game did not answer. Check where you are before you try again.' end
    Panel.record(src, access, { kind = 'players', did = 'went to', person = person, title = 'Went to a player', quiet = true })
    return ('You are next to %s.'):format(person.name)
end

function DO.bring(src, access, person)
    if Spectate.active[src] then return nil, 'Stop spectating first. While you spectate, your own position is hidden.' end
    Spectate.stop(person.src, 'A staff member is moving you.')
    local to, from = Panel.point(src), Panel.point(person.src)
    if not to or not from then return nil, ('%s is still loading in. Try again in a moment.'):format(person.name) end
    to.air, from.air = Moves.air(src), Moves.air(person.src)
    if not Moves.put(person.src, to) then return nil, noAnswer(person.name) end
    Moves.back[person.src] = Moves.back[person.src] or from
    Panel.record(src, access, { kind = 'players', did = 'brought', person = person, title = 'Brought a player' })
    return ('%s is next to you. Use Return to send them back.'):format(person.name)
end

DO['return'] = function(src, access, person)
    local to = Moves.back[person.src]
    if not to then return nil, 'Nobody has brought them, so there is no place to return to.' end
    Spectate.stop(person.src, 'A staff member is moving you.')
    if not Moves.put(person.src, to, 'exact') then return nil, noAnswer(person.name) end
    Moves.back[person.src] = nil
    Panel.record(src, access, { kind = 'players', did = 'returned', person = person, title = 'Returned a player' })
    return ('%s is back where they were.'):format(person.name)
end

function DO.spectate(src, access, person, on)
    if on == false then
        if not Spectate.active[src] then return nil, 'You are not spectating anybody.' end
        if not Spectate.stop(src) then return nil, 'Your game did not answer. Your old position is saved and will be tried again.' end
        return 'You are back where you were.'
    end
    local ok, problem = Spectate.start(src, person)
    if not ok then return nil, problem end
    Panel.record(src, access, { kind = 'players', did = 'spectated', person = person, title = 'Spectated a player' })
    return ('You are spectating %s.'):format(person.name)
end

function DO.freeze(src, access, person, on)
    if on == nil then return nil, 'This request was not valid.' end
    if not Moves.ask(person.src, 'freeze', { on = on }) then return nil, noAnswer(person.name) end
    Moves.frozen[person.src] = on and { by = src, name = playerName(src) } or nil
    Panel.record(src, access, {
        kind = 'players', did = on and 'froze' or 'unfroze', person = person, title = on and 'Froze a player' or 'Unfroze a player',
        before = on and 'Free to move' or 'Frozen', after = on and 'Frozen' or 'Free to move',
    })
    return (on and '%s is frozen and has been told why.' or '%s can move again.'):format(person.name)
end

function DO.heal(src, access, person)
    if Moves.dead(person.src) then return nil, ('%s is down. Healing does not work on somebody who is down.'):format(person.name) end
    local before = Moves.health(person.src)
    if not Moves.ask(person.src, 'heal', {}) then return nil, noAnswer(person.name) end
    local healed = Panel.waitFor(2500, function() return Moves.health(person.src) >= 95 end)
    if not healed then return nil, ('The health of %s did not go up. Another script may be changing it.'):format(person.name) end
    Panel.record(src, access, { kind = 'players', did = 'healed', person = person, title = 'Healed a player', before = ('%d %% health'):format(before), after = '100 % health' })
    return ('%s has full health.'):format(person.name)
end

function DO.revive(src, access, person)
    local problem = Moves.reviveProblem()
    if problem then return nil, problem end
    if not Moves.dead(person.src) then return nil, ('%s is not down.'):format(person.name) end
    if not Moves.ask(person.src, 'revive', {}) then return nil, noAnswer(person.name) end
    if not Panel.waitFor(3000, function() return not Moves.dead(person.src) end) then return nil, ('%s is still down. Another script may be controlling this.'):format(person.name) end
    Panel.record(src, access, { kind = 'players', did = 'revived', person = person, title = 'Revived a player' })
    return ('%s was revived.'):format(person.name)
end

local RANKED = { bring = true, ['return'] = true, freeze = true }
local NOT_SELF = { teleport = true, spectate = true }
local NEEDS = { teleport = 'players.teleport', bring = 'players.bring', ['return'] = 'players.return', spectate = 'players.spectate', freeze = 'players.freeze', heal = 'players.heal', revive = 'players.revive' }

Panel.calls['player.live'] = {
    permission = { 'players.teleport', 'players.bring', 'players.return', 'players.spectate', 'players.freeze', 'players.heal', 'players.revive' },
    safe = function(args) return args.on == false and (args.action == 'spectate' or args.action == 'freeze') end,
    fields = { id = 'person', action = 'word', on = '?boolean' },
    limit = 150,
    run = function(src, args, access)
        local act = DO[args.action]
        if not act then
            Guard.forged(src, 'player.live', 'an unknown action')
            return nil, 'This request was not valid.'
        end
        if not Access.can(src, NEEDS[args.action]) then return nil, 'Your role does not allow this.', 'denied' end
        if args.action == 'spectate' and args.on == false then return act(src, access, nil, false) end
        local person = People.find(args.id)
        if not person then return nil, Panel.MISSING, 'gone' end
        if not person.src then return nil, ('%s has left the server. Nothing was changed.'):format(person.name), 'gone' end
        if NOT_SELF[args.action] and person.src == src then return nil, 'You can\'t do this to yourself.' end
        if RANKED[args.action] then
            local problem = Panel.rankProblem(src, access, person)
            if problem then return nil, problem, 'denied' end
        end
        return act(src, access, person, args.on)
    end,
}

function Moves.release(src)
    for target, by in pairs(Moves.frozen) do
        if by.by == src then
            Moves.frozen[target] = nil
            CreateThread(function() Moves.ask(target, 'freeze', { on = false }) end)
        end
    end
end

function Moves.forget(src)
    Moves.left(src)
    Moves.frozen[src], Moves.back[src] = nil, nil
end

function Moves.stopAll()
    for target in pairs(Moves.frozen) do TriggerClientEvent('dev_admin:do', target, 0, 'freeze', { on = false }) end
end

local lastNumber, busy, last = {}, {}, {}

local REPEAT = 1500
local OLD = 'This request was already sent.'

local function signature(args)
    local keys, parts = {}, {}
    for key in pairs(args) do keys[#keys + 1] = tostring(key) end
    table.sort(keys)
    for i, key in ipairs(keys) do parts[i] = ('%s=%s'):format(key, tostring(args[key])) end
    return table.concat(parts, '|')
end

local function refused(src, access, name, args, message)
    if not oncePer(('panel refused %d %s'):format(src, name), 10000) then return end
    local call = Panel.calls[name]
    local person = call and call.fields.id == 'person' and Panel.whole(args.id) and args.id ~= 0 and People.find(args.id) or nil
    Database.record({
        actor = src, rank = access and access.rank or nil, action = ('Tried: %s'):format(name), result = 'refused', reason = message,
        target = person and { id = person.account, name = person.name } or nil,
    })
end

local function perform(src, name, args)
    if name == 'player.ban' then return Players.ban(src, args) end
    if Staff.knows(name) then return Staff.call(src, name, args) end
    local call = Panel.calls[name]
    if not call then
        Guard.forged(src, 'dev_admin:call', 'an unknown action')
        return false, 'This action does not exist.', 'failed'
    end
    if Guard.tooOften(src, name, call.limit or 12, 10000) then return false, 'That was too fast. Wait a few seconds.', 'failed' end
    local access, message = Access.staff(src)
    if not access then return false, message, Access.connected and 'denied' or 'offline' end
    if not Panel.fits(args, call.fields) then
        Guard.forged(src, name, 'wrong data')
        return false, 'This request was not valid.', 'failed'
    end
    if not Panel.allowed(src, call.permission) then
        refused(src, access, name, args, 'Their role does not allow this.')
        return false, 'Your role does not allow this.', 'denied'
    end
    if not call.offDuty and not Panel.onDuty(access) then return false, 'You are off duty. Clock on first.', 'denied' end
    if not Database.ready and not (call.safe and call.safe(args)) then return false, 'The database is not connected, so nothing can be written down. Staff actions wait for it.', 'offline' end

    local key, mark = ('%d %s'):format(src, name), signature(args)
    local running = ('%s %s'):format(key, mark)
    if busy[running] then return false, 'This is still running.', 'failed' end
    if not call.again and last[key] and last[key].mark == mark and GetGameTimer() - last[key].at < REPEAT then return false, 'This was just done.', 'failed' end
    busy[running] = true
    local worked, text, problem, reason = pcall(call.run, src, args, access)
    busy[running] = nil
    if not worked then
        Log.warn(('%s failed: %s'):format(name, text))
        return false, 'The server could not finish this. Look at what changed before you try again.', 'failed'
    end
    if not text then
        if reason == 'denied' then refused(src, access, name, args, problem) end
        return false, problem or 'Nothing was changed.', reason or 'failed'
    end
    last[key] = { mark = mark, at = GetGameTimer() }
    return true, text
end

local function numbered(src, id, event)
    if not Panel.whole(id) or id < 1 or id > 2 ^ 40 then
        Guard.forged(src, event, 'wrong data')
        return false
    end
    if lastNumber[src] and id <= lastNumber[src] then
        Guard.forged(src, event, 'a repeated request')
        return false
    end
    lastNumber[src] = id
    return true
end

Guard.on('dev_admin:call', { limit = 400, seconds = 10, types = { 'number', 'string', 'table' }, staff = true }, function(src, id, name, args)
    if not numbered(src, id, 'dev_admin:call') then return TriggerClientEvent('dev_admin:answer', src, id, false, OLD, 'failed') end
    if #name > 40 then return Guard.forged(src, 'dev_admin:call', 'an unknown action') end
    local ok, text, reason = perform(src, name, args)
    if ok then
        Players.forget()
        Live.touch()
    end
    if GetPlayerName(tostring(src)) then TriggerClientEvent('dev_admin:answer', src, id, ok, text, reason) end
end)

Guard.on('dev_admin:watch', { limit = 80, seconds = 10, types = { 'number', 'string', 'table' }, staff = true }, function(src, id, topic, args)
    if not numbered(src, id, 'dev_admin:watch') then return end
    if #topic > 40 then return Guard.forged(src, 'dev_admin:watch', 'an unknown page') end
    for key in pairs(args) do
        if key ~= 'value' then return Guard.forged(src, 'dev_admin:watch', 'wrong data') end
    end
    Live.add(src, id, topic, args.value)
end)

Guard.on('dev_admin:unwatch', { limit = 160, seconds = 10, types = { 'number' }, staff = true }, function(src, id)
    Live.drop(src, id)
end)

function Panel.release(src)
    Tools.off(src)
    Moves.release(src)
    if Spectate.active[src] then CreateThread(function() Spectate.stop(src) end) end
end

function Panel.review(src)
    local access = Access.staff(src)
    Session.changed(src)
    if not access then Live.drop(src) end
    if not access or not Panel.onDuty(access) then return Panel.release(src) end
    Tools.review(src)
    if Spectate.active[src] and not Access.can(src, 'players.spectate') then CreateThread(function() Spectate.stop(src, 'Your role no longer allows spectating.') end) end
    if not Access.can(src, 'players.freeze') then Moves.release(src) end
end

function Panel.reviewAll()
    Session.changed()
    for src in pairs(People.online) do Panel.review(src) end
end

AddEventHandler('dev_discord:permissionsChanged', function(player)
    local src = validSource(player)
    if not src then return end
    People.rank(src)
    Panel.review(src)
    Live.touch('players')
end)

AddEventHandler('dev_discord:dutyChanged', function(player, duty)
    local src = validSource(player)
    if not src or type(duty) ~= 'table' then return end
    Session.changed(src)
    if not duty.on then
        local access = Access.staff(src)
        if not access or not access.emergency then Panel.release(src) end
    end
    local text = duty.on and (duty.reason == 'Automatic' and 'Clocked on when your character loaded.') or duty.on and duty.reason == 'By hand' and 'You clocked on.' or not duty.on and 'Your shift has ended.' or nil
    if text then Notices.add(src, { title = duty.on and 'You\'re on duty' or 'You\'re off duty', text = text, tone = duty.on and 'ok' or 'plain' }) end
    Live.touch('dashboard')
end)

AddEventHandler('dev_discord:started', function()
    for src in pairs(People.online) do People.rank(src) end
    Panel.reviewAll()
end)

AddEventHandler('playerDropped', function()
    local src = validSource(source)
    if not src then return end
    Live.drop(src)
    Moves.release(src)
    Moves.forget(src)
    Spectate.forget(src)
    Tools.forget(src)
    Session.forget(src)
    Players.pending[src], lastNumber[src] = nil, nil
    local prefix = ('%d '):format(src)
    for _, list in ipairs({ busy, last }) do
        for key in pairs(list) do
            if key:sub(1, #prefix) == prefix then list[key] = nil end
        end
    end
    People.leave(src)
    Live.touch('players')
    Live.touch('player')
end)

AddEventHandler('onResourceStop', function(name)
    if name == 'dev_discord' then
        SetTimeout(0, Panel.reviewAll)
    elseif name == RESOURCE then
        Spectate.stopAll()
        Moves.stopAll()
        World.reset()
    end
end)

function Panel.start()
    local ok, problem = pcall(People.start)
    if not ok then
        Log.warn(('The panel could not load its data: %s'):format(problem))
        return false
    end
    Reports.changed()
    for src in pairs(People.online) do Spectate.repair(src) end
    return true
end

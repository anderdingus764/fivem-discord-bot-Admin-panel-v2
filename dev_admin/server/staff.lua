Staff = {}

local DAY = 86400000
local LEVELS = { helper = 1, moderator = 2, admin = 3, senior_admin = 4, owner = 5 }
local busy, last = {}, {}

local function whole(value)
    return type(value) == 'number' and value == math.floor(value) and math.abs(value) < 2 ^ 52
end

local FIELDS = {
    id = function(v) return whole(v) and v > 0 end,
    text = function(v) return type(v) == 'string' and #v <= 4000 end,
    number = function(v) return whole(v) end,
    boolean = function(v) return type(v) == 'boolean' end,
    list = function(v)
        if type(v) ~= 'table' or #v > 20 then return false end
        for key, item in pairs(v) do
            if type(key) ~= 'number' or type(item) ~= 'string' or #item > 80 then return false end
        end
        return true
    end,
    value = function(v) return type(v) == 'boolean' or whole(v) or (type(v) == 'string' and #v <= 40) end,
}

local function fits(args, fields)
    if type(args) ~= 'table' then return false end
    for key in pairs(args) do
        if not fields[key] then return false end
    end
    for key, kind in pairs(fields) do
        local optional = kind:sub(1, 1) == '?'
        local value = args[key]
        if value == nil then
            if not optional then return false end
        elseif not FIELDS[optional and kind:sub(2) or kind](value) then
            return false
        end
    end
    return true
end

local function person(src)
    return { id = playerIdentity(src), name = playerName(src) }
end

local function reasonOf(args)
    local reason = cleanText(args.reason, 300)
    if utf8.len(reason) < 3 then return nil end
    return reason
end

local function rankProblem(src, access, identifiers)
    for _, target in ipairs(Identity.online(identifiers)) do
        if target == src then return 'You can\'t do this to yourself.' end
        local level, known = Access.level(target)
        if not known then return 'The role of this player can\'t be checked right now. Try again in a moment.' end
        if level >= access.level then return 'You can\'t do this to someone with your rank or a higher one.' end
    end
    for _, identifier in ipairs(identifiers) do
        if identifier == playerIdentity(src) then return 'You can\'t do this to yourself.' end
        if Identity.kind(identifier) == 'discord' then
            local rows = Database.query("SELECT actor_rank FROM dev_admin_actions WHERE actor_id = ? AND actor_rank <> '' ORDER BY id DESC LIMIT 1", { identifier })
            local level = rows[1] and LEVELS[rows[1].actor_rank] or 0
            if level >= access.level then return 'This person was last seen here with your rank or a higher one.' end
        end
    end
    return nil
end

local function record(src, access, action, target, reason, before, after)
    Database.record({ actor = src, rank = access.rank, action = action, target = target, reason = reason, before = before, after = after })
    Alerts.log('punishment_log', { action = action, actor = src, target = target and target.name or nil, reason = reason, before = before, after = after })
end

local function lengthText(expiresAt)
    return expiresAt and ('until %s'):format(dateText(expiresAt)) or 'permanent'
end

function Staff.ban(src, access, target, args)
    local reason = reasonOf(args)
    if not reason then return nil, 'Write a reason of at least 3 letters.' end
    local permanent = args.seconds == nil
    if not permanent and (args.seconds < 60 or args.seconds > 365 * 86400) then return nil, 'A temporary ban can last from 1 minute to 365 days.' end
    if permanent and not Access.can(src, 'players.ban.permanent') then return nil, 'Your role can\'t ban permanently.', 'denied' end
    if not permanent and not Access.can(src, 'players.ban.temporary') and not Access.can(src, 'players.ban.permanent') then return nil, 'Your role can\'t ban.', 'denied' end
    if #target.identifiers == 0 then return nil, 'This player has no account ID that could be banned.' end
    local problem = rankProblem(src, access, target.identifiers)
    if problem then return nil, problem, 'denied' end
    if Bans.direct(target.identifiers) then return nil, ('%s is already banned. Lift that ban first if you want a different one.'):format(target.name) end

    local expiresAt = not permanent and nowMs() + args.seconds * 1000 or nil
    local ban = Bans.create({
        name = target.name, identifiers = target.identifiers, tokens = target.tokens, ip = target.ip, range = target.range,
        reason = reason, expiresAt = expiresAt, protect = args.protect ~= false, source = 'panel', by = person(src),
    })
    record(src, access, permanent and 'Permanent ban' or 'Temporary ban', { id = ban.account, name = ban.name }, reason, nil, ('B%d, %s%s'):format(ban.id, lengthText(expiresAt), ban.protect and ', with network and hardware protection' or ''))
    return ('%s is banned %s. Case B%d.'):format(ban.name, lengthText(expiresAt), ban.id), nil, nil, ban
end

local function attemptOr(id)
    local row = Attempts.get(id)
    if not row then return nil, 'This case does not exist any more.', 'gone' end
    return row
end

local function playersOf(row)
    if row.account ~= '' then return { { identifier = row.account, name = row.name } } end
    local players = {}
    for i, identifier in ipairs(row.list) do players[i] = { identifier = identifier, name = row.name } end
    return players
end

local function lift(src, args, access)
    local ban = Bans.get(args.id)
    if not ban then return nil, 'This ban has already ended.', 'gone' end
    local reason = reasonOf(args)
    if not reason then return nil, 'Write a reason of at least 3 letters.' end
    if ban.source == 'txadmin' and not args.leftover then
        return nil, 'This ban was made in txAdmin, and txAdmin keeps refusing the player. Remove it there and it disappears here too.'
    end
    Bans.finish(ban, 'revoked', person(src), reason)
    record(src, access, 'Unban', { id = ban.account, name = ban.name }, reason, ('B%d, %s'):format(ban.id, lengthText(ban.expiresAt)), 'lifted')
    return ('%s can join again. Everything linked to ban B%d is released.'):format(ban.name, ban.id)
end

local function banPlayer(src, args, access)
    if not GetPlayerName(tostring(args.id)) then return nil, 'This player is not on the server any more.', 'gone' end
    return Staff.ban(src, access, Identity.collect(args.id), args)
end

local function resolve(ref)
    local kind, id = ref:match('^(%a+):(%d+)$')
    if kind == 'player' then
        local src = validSource(id)
        if not src or not GetPlayerName(tostring(src)) then return nil end
        local someone = Identity.collect(src)
        return someone.account and { identifier = someone.account, name = someone.name } or nil
    elseif kind == 'attempt' then
        local row = Attempts.get(tonumber(id))
        return row and playersOf(row)[1] or nil
    end
    local identifier = Identity.normal(ref, true)
    return identifier and { identifier = identifier, name = '' } or nil
end

local CALLS = {
    ['player.ban'] = {
        permission = { 'players.ban.temporary', 'players.ban.permanent' },
        fields = { id = 'id', reason = 'text', seconds = '?number', protect = '?boolean' },
        run = banPlayer,
    },
    ['ban.create'] = {
        permission = { 'players.ban.temporary', 'players.ban.permanent' },
        fields = { attempt = '?id', identifier = '?text', name = '?text', reason = 'text', seconds = '?number', protect = '?boolean' },
        run = function(src, args, access)
            if args.attempt then
                local row, problem, why = attemptOr(args.attempt)
                if not row then return nil, problem, why end
                local text, wrong, reason, ban = Staff.ban(src, access, { name = row.name, identifiers = row.list }, args)
                if text then Attempts.review(row, 'banned', person(src), ('Ban B%d'):format(ban.id)) end
                return text, wrong, reason
            end
            local identifier = Identity.normal(args.identifier or '', true)
            if not identifier then return nil, 'This is not a valid account ID. It looks like discord:123456789012345678 or fivem:123456.' end
            local name = cleanText(args.name, 64)
            return Staff.ban(src, access, { name = name ~= '' and name or 'Unknown', identifiers = { identifier } }, args)
        end,
    },
    ['ban.lift'] = { permission = 'players.unban', fields = { id = 'id', reason = 'text', leftover = '?boolean' }, run = lift },
    ['punishment.lift'] = { permission = 'players.unban', fields = { id = 'id', reason = 'text', leftover = '?boolean' }, run = lift },
    ['protection.approve'] = {
        permission = 'protection.review',
        fields = { id = 'id', reason = 'text' },
        run = function(src, args, access)
            local row, problem, why = attemptOr(args.id)
            if not row then return nil, problem, why end
            local reason = reasonOf(args)
            if not reason then return nil, 'Write a reason of at least 3 letters.' end
            if row.decision ~= 'hold' or (row.state ~= 'open' and row.state ~= 'denied') then return nil, 'Only connections that wait for review can be approved.' end
            problem = rankProblem(src, access, row.list)
            if problem then return nil, problem, 'denied' end
            local hours = Settings.values.approveHours
            Exceptions.create({ kind = 'once', label = row.name, reason = reason, attempt = row.id, expiresAt = nowMs() + hours * 3600000, by = person(src), players = playersOf(row) })
            Attempts.review(row, 'approved', person(src), reason)
            record(src, access, 'Connection approved', { id = row.account, name = row.name }, reason, nil, ('R%d, for %d hours'):format(row.id, hours))
            return ('%s can join for the next %d hours.'):format(row.name, hours)
        end,
    },
    ['protection.deny'] = {
        permission = 'protection.review',
        fields = { id = 'id', reason = 'text' },
        run = function(src, args, access)
            local row, problem, why = attemptOr(args.id)
            if not row then return nil, problem, why end
            local reason = reasonOf(args)
            if not reason then return nil, 'Write a reason of at least 3 letters.' end
            if row.decision ~= 'hold' or row.state ~= 'open' then return nil, 'This connection is not waiting for review any more.' end
            problem = rankProblem(src, access, row.list)
            if problem then return nil, problem, 'denied' end
            Attempts.review(row, 'denied', person(src), reason)
            record(src, access, 'Connection denied', { id = row.account, name = row.name }, reason, nil, ('R%d'):format(row.id))
            return ('%s stays out.'):format(row.name)
        end,
    },
    ['protection.allow'] = {
        permission = 'protection.exceptions',
        fields = { id = 'id', reason = 'text', days = '?number' },
        run = function(src, args, access)
            local row, problem, why = attemptOr(args.id)
            if not row then return nil, problem, why end
            local reason = reasonOf(args)
            if not reason then return nil, 'Write a reason of at least 3 letters.' end
            if row.why == 'ban' then return nil, 'This account itself is banned. Lift the ban instead.' end
            if row.why == 'evasion' then return nil, 'This case is about matching hardware. Use Unlink if the match is wrong.' end
            if args.days and (args.days < 1 or args.days > 3650) then return nil, 'Choose 1 to 3650 days, or no end.' end
            problem = rankProblem(src, access, row.list)
            if problem then return nil, problem, 'denied' end
            Exceptions.create({ kind = 'always', label = row.name, reason = reason, attempt = row.id, expiresAt = args.days and nowMs() + args.days * DAY or nil, by = person(src), players = playersOf(row) })
            Attempts.review(row, 'allowed', person(src), reason)
            record(src, access, 'Always allowed', { id = row.account, name = row.name }, reason, nil, ('R%d, %s'):format(row.id, args.days and ('for %d days'):format(args.days) or 'no end'))
            return ('%s passes the network and VPN checks from now on.'):format(row.name)
        end,
    },
    ['protection.unlink'] = {
        permission = 'protection.exceptions',
        fields = { id = 'id', reason = 'text' },
        run = function(src, args, access)
            local row, problem, why = attemptOr(args.id)
            if not row then return nil, problem, why end
            local reason = reasonOf(args)
            if not reason then return nil, 'Write a reason of at least 3 letters.' end
            local ban = Bans.get(row.ban_id)
            if not ban then return nil, 'The ban of this case has already ended, so nothing is linked.', 'gone' end
            for _, identifier in ipairs(row.list) do
                local entry = ban.identifiers[identifier]
                if entry and entry.attempt == 0 and entry.strength == 'direct' then
                    return nil, ('The %s account of this player is the banned one. Lift the ban instead.'):format(Identity.name(identifier))
                end
            end
            problem = rankProblem(src, access, row.list)
            if problem then return nil, problem, 'denied' end
            local ids = {}
            for i, other in ipairs(Database.query('SELECT id FROM dev_admin_attempts WHERE ban_id = ? AND account = ?', { ban.id, row.account })) do ids[i] = other.id end
            local players = {}
            for i, identifier in ipairs(row.list) do players[i] = { identifier = identifier, name = row.name } end
            Exceptions.create({ kind = 'wrong_match', label = row.name, reason = reason, ban = ban.id, attempt = row.id, by = person(src), players = players })
            Bans.unlearn(ban, ids)
            Attempts.review(row, 'unlinked', person(src), reason)
            if row.account ~= '' then Seen.trust(row.account) end
            record(src, access, 'Account unlinked', { id = row.account, name = row.name }, reason, ('linked to B%d'):format(ban.id), 'free')
            return ('%s is not linked to ban B%d any more, and won\'t be matched with it again.'):format(row.name, ban.id)
        end,
    },
    ['protection.exception'] = {
        permission = 'protection.exceptions',
        fields = { kind = 'text', label = 'text', reason = 'text', players = 'list', days = '?number' },
        run = function(src, args, access)
            if args.kind ~= 'vpn' and args.kind ~= 'household' and args.kind ~= 'always' then return nil, 'Choose a VPN exception, a household or always allow.' end
            local reason, label = reasonOf(args), cleanText(args.label, 64)
            if not reason or label == '' then return nil, 'Write a name and a reason.' end
            if args.days and (args.days < 1 or args.days > 3650) then return nil, 'Choose 1 to 3650 days, or no end.' end
            local players, known = {}, {}
            for _, ref in ipairs(args.players) do
                local player = resolve(ref)
                if not player then return nil, 'One of these players could not be found. Use someone on the server, a case, or an account ID.' end
                if not known[player.identifier] then
                    known[player.identifier] = true
                    players[#players + 1] = player
                end
            end
            if #players < (args.kind == 'household' and 2 or 1) then return nil, args.kind == 'household' and 'A household needs at least 2 players.' or 'Choose a player.' end
            local exception = Exceptions.create({ kind = args.kind, label = label, reason = reason, expiresAt = args.days and nowMs() + args.days * DAY or nil, by = person(src), players = players })
            record(src, access, 'Exception added', { id = players[1].identifier, name = label }, reason, nil, ('%s, %d %s, %s'):format(Exceptions.kinds[args.kind], #players, #players == 1 and 'player' or 'players', args.days and ('for %d days'):format(args.days) or 'no end'))
            return ('Saved: %s for %s.'):format(Exceptions.kinds[exception.kind], label)
        end,
    },
    ['protection.exception.end'] = {
        permission = 'protection.exceptions',
        fields = { id = 'id', reason = 'text' },
        run = function(src, args, access)
            local exception = Exceptions.list[args.id]
            if not exception then return nil, 'This exception has already ended.', 'gone' end
            local reason = reasonOf(args)
            if not reason then return nil, 'Write a reason of at least 3 letters.' end
            Exceptions.finish(exception, playerName(src))
            record(src, access, 'Exception ended', { id = exception.players[1].identifier, name = exception.label }, reason, Exceptions.kinds[exception.kind], 'ended')
            return ('The exception for %s has ended.'):format(exception.label)
        end,
    },
    ['protection.setting'] = {
        permission = 'settings.manage',
        fields = { name = 'text', value = 'value' },
        run = function(src, args, access)
            local s = Settings.describe(args.name)
            if not s or not Settings.valid(args.name, args.value) then return nil, 'This value is not possible.' end
            local before = Settings.values[args.name]
            if before == args.value then return ('%s is already set to that.'):format(s.label) end
            Settings.set(args.name, args.value, playerIdentity(src))
            Bans.version = Bans.version + 1
            TriggerEvent('dev_admin:changed', 'protection.settings')
            Database.record({ actor = src, rank = access.rank, action = ('Setting: %s'):format(s.label), before = tostring(before), after = tostring(args.value) })
            Alerts.log('admin_log', { action = 'Ban protection setting changed', actor = src, reason = s.label, before = tostring(before), after = tostring(args.value), level = 'warn' })
            return ('Saved: %s.'):format(s.label)
        end,
    },
    ['protection.network'] = {
        permission = 'settings.manage',
        fields = { address = 'text' },
        run = function(src, args, access)
            if not Identity.canHash() then return nil, 'Add dev_admin_hash_secret to server.cfg first.' end
            local same = Network.ownerTest(src, args.address)
            if same == nil then return nil, 'This is not a public IP address.' end
            Database.record({ actor = src, rank = access.rank, action = 'Checked the IP addresses', after = same and 'matches' or 'does not match' })
            if same then return 'Matches. The server sees real addresses, so network rules and the VPN check can work.' end
            return nil, 'Does not match. Either your address changed, or the host hides the real addresses.'
        end,
    },
}

local function allowed(src, permission)
    if type(permission) == 'string' then return Access.can(src, permission) end
    for _, name in ipairs(permission) do
        if Access.can(src, name) then return true end
    end
    return false
end

local function enter(src, name, permission, limit)
    if Guard.tooOften(src, name, limit, 10000) then return nil, 'That was too fast. Wait a few seconds.', 'failed' end
    local access, message = Access.staff(src)
    if not access then
        if Access.connected and not Guard.staffSeen[src] then Guard.forged(src, name, 'not a staff member') end
        return nil, message, Access.connected and 'denied' or 'offline'
    end
    if not allowed(src, permission) then return nil, 'Your role does not allow this.', 'denied' end
    return access
end

local function signature(args)
    local keys, parts = {}, {}
    for key in pairs(args) do keys[#keys + 1] = tostring(key) end
    table.sort(keys)
    for i, key in ipairs(keys) do
        local value = args[key]
        parts[i] = ('%s=%s'):format(key, type(value) == 'table' and table.concat(value, ',') or tostring(value))
    end
    return table.concat(parts, '|')
end

function Staff.knows(name)
    return CALLS[name] ~= nil
end

function Staff.call(src, name, args)
    src = validSource(src)
    local call = CALLS[name]
    if not src or not call then return false, 'This action does not exist.', 'failed' end
    local access, message, why = enter(src, name, call.permission, 10)
    if not access then
        if why == 'denied' and Guard.staffSeen[src] and oncePer(('refused %d %s'):format(src, name), 60000) then
            Database.record({ actor = src, action = ('Tried: %s'):format(name), result = 'refused', reason = message })
        end
        return false, message, why
    end
    if not fits(args, call.fields) then
        Guard.forged(src, name, 'wrong data')
        return false, 'This request was not valid.', 'failed'
    end
    if not access.emergency and not (access.duty and access.duty.on) then return false, 'You are off duty. Clock on first.', 'denied' end

    local key = ('%d %s'):format(src, name)
    if busy[key] then return false, 'This is still running.', 'failed' end
    local mark = signature(args)
    if last[key] and last[key].mark == mark and GetGameTimer() - last[key].at < 3000 then return false, 'This was just done.', 'failed' end
    busy[key] = true
    local worked, text, problem, reason = pcall(call.run, src, args, access)
    busy[key] = nil
    if not worked then
        Log.warn(('%s failed: %s'):format(name, text))
        return false, 'The database did not answer. Nothing is confirmed, so check before you try again.', 'failed'
    end
    if not text then
        if reason == 'denied' then Database.record({ actor = src, rank = access.rank, action = ('Tried: %s'):format(name), result = 'refused', reason = problem }) end
        return false, problem, reason or 'failed'
    end
    last[key] = { mark = mark, at = GetGameTimer() }
    return true, text
end

function Staff.forget(src)
    local prefix = ('%d '):format(src)
    for _, list in ipairs({ busy, last }) do
        for key in pairs(list) do
            if key:sub(1, #prefix) == prefix then list[key] = nil end
        end
    end
end

local STATUS = { open = 'Waiting for review', denied = 'Denied', approved = 'Approved once', allowed = 'Always allowed', banned = 'Banned', unlinked = 'Unlinked', closed = 'Ban ended', done = 'Refused', flag = 'Let in and flagged', test = 'Let in, test mode' }
local WHY = { ban = 'Banned account', evasion = 'Ban evasion', match = 'Possible link', vpn = 'VPN or proxy', hosting = 'Hosting company', unchecked = 'VPN check missing' }

local function decoded(row)
    local ok, signals = pcall(json.decode, row.signals)
    return ok and type(signals) == 'table' and signals or {}
end

local function attemptRow(row)
    local ban = Bans.get(row.ban_id)
    return {
        id = row.id, case = ('R%d'):format(row.id), name = row.name, at = row.created_at, lastAt = row.last_at, tries = row.tries,
        decision = row.decision, why = WHY[row.why] or row.why, status = row.state, statusText = STATUS[row.state] or row.state,
        confidence = Messages.confidence(row.confidence), summary = Messages.summary(type(row.signals) == 'table' and row.signals or decoded(row)),
        ban = row.ban_id > 0 and { id = row.ban_id, case = ('B%d'):format(row.ban_id), name = ban and ban.name or nil, active = ban ~= nil } or nil,
        linked = row.linked == 1, enforced = row.enforced == 1,
    }
end

local function banRow(ban)
    return {
        id = ban.id, case = ('B%d'):format(ban.id), name = ban.name, reason = ban.reason, by = ban.createdName, at = ban.createdAt,
        ['until'] = ban.expiresAt, source = ban.source, protect = ban.protect, linked = Bans.linked(ban),
    }
end

local READS = {
    ['protection.overview'] = {
        permission = 'protection.view',
        run = function(src)
            local waiting = Database.query("SELECT COUNT(*) AS n FROM dev_admin_attempts WHERE state = 'open'")[1].n
            local today = Database.query("SELECT COUNT(*) AS n FROM dev_admin_attempts WHERE last_at >= ? AND decision IN ('block', 'hold')", { nowMs() - DAY })[1].n
            return {
                mode = Protection.mode(), testMode = Settings.values.testMode, testSince = tonumber(Settings.state('testSince') or ''),
                bans = Bans.count(), waiting = waiting, today = today,
                network = Network.state, networkText = Network.explain(), hashing = Identity.canHash(),
                vpn = not Vpn.hasKey() and 'no_key' or Vpn.problem and 'problem' or 'ready', vpnText = Vpn.problem,
                can = {
                    review = Access.can(src, 'protection.review'), exceptions = Access.can(src, 'protection.exceptions'), settings = Access.can(src, 'settings.manage'),
                    unban = Access.can(src, 'players.unban'), banTemporary = Access.can(src, 'players.ban.temporary'), banPermanent = Access.can(src, 'players.ban.permanent'),
                },
            }
        end,
    },
    ['protection.queue'] = {
        permission = 'protection.view',
        run = function()
            local list = {}
            for i, row in ipairs(Database.query("SELECT * FROM dev_admin_attempts WHERE state = 'open' ORDER BY last_at DESC LIMIT 100")) do list[i] = attemptRow(row) end
            return list
        end,
    },
    ['protection.attempts'] = {
        permission = 'protection.view',
        args = function(v) return v == nil or (whole(v) and v > 0) end,
        run = function(_, before)
            local list = {}
            for i, row in ipairs(Database.query('SELECT * FROM dev_admin_attempts WHERE id < ? ORDER BY id DESC LIMIT 50', { before or 4503599627370496 })) do list[i] = attemptRow(row) end
            return list
        end,
    },
    ['protection.bans'] = {
        permission = 'protection.view',
        args = function(v) return v == nil or (type(v) == 'string' and #v <= 200) end,
        run = function(_, text)
            local wanted, list = cleanText(text or '', 100):lower(), {}
            for id in pairs(Bans.list) do
                local ban = Bans.get(id)
                if ban and (wanted == '' or ('b%d %s %s %s'):format(ban.id, ban.name, ban.reason, ban.createdName):lower():find(wanted, 1, true)) then list[#list + 1] = banRow(ban) end
            end
            table.sort(list, function(a, b) return a.id > b.id end)
            for i = #list, 201, -1 do list[i] = nil end
            return list
        end,
    },
    ['protection.ban'] = {
        permission = 'protection.view',
        args = function(v) return whole(v) and v > 0 end,
        run = function(_, id)
            local ban = Bans.get(id)
            if not ban then return nil, 'This ban has ended.', 'gone' end
            local answer = banRow(ban)
            answer.accounts = {}
            for identifier, entry in pairs(ban.identifiers) do
                local item = Identity.masked(identifier)
                item.added = entry.attempt > 0 and ('R%d'):format(entry.attempt) or nil
                item.past = entry.strength == 'past'
                answer.accounts[#answer.accounts + 1] = item
            end
            table.sort(answer.accounts, function(a, b) return a.kind .. a.masked < b.kind .. b.masked end)
            local hardware = 0
            for _ in pairs(ban.signals.token) do hardware = hardware + 1 end
            answer.hardware = hardware
            answer.networks = next(ban.signals.ip) ~= nil
            answer.attempts = {}
            for i, row in ipairs(Database.query('SELECT * FROM dev_admin_attempts WHERE ban_id = ? ORDER BY id DESC LIMIT 100', { id })) do answer.attempts[i] = attemptRow(row) end
            return answer
        end,
    },
    ['protection.case'] = {
        permission = 'protection.view',
        args = function(v) return whole(v) and v > 0 end,
        run = function(src, id, access)
            local row, problem, why = attemptOr(id)
            if not row then return nil, problem, why end
            local answer = attemptRow(row)
            answer.accounts, answer.signals = {}, Messages.explain(row.signals)
            for i, identifier in ipairs(row.list) do answer.accounts[i] = Identity.masked(identifier) end
            if row.reviewed_at > 0 then answer.review = { by = row.reviewed_name, at = row.reviewed_at, note = row.review_note } end
            local ban = Bans.get(row.ban_id)
            if ban then answer.banDetails = banRow(ban) end
            local mine = rankProblem(src, access, row.list) == nil
            local review, exceptions = mine and Access.can(src, 'protection.review'), mine and Access.can(src, 'protection.exceptions')
            local waiting = row.decision == 'hold' and (row.state == 'open' or row.state == 'denied')
            answer.can = {
                approve = review and waiting, deny = review and row.decision == 'hold' and row.state == 'open',
                allow = exceptions and row.why ~= 'ban' and row.why ~= 'evasion' and row.state ~= 'allowed',
                unlink = exceptions and ban ~= nil and row.why ~= 'ban' and row.state ~= 'unlinked' or exceptions and ban ~= nil and row.linked == 1 and row.state ~= 'unlinked',
                ban = mine and row.why ~= 'ban' and (Access.can(src, 'players.ban.temporary') or Access.can(src, 'players.ban.permanent')),
            }
            return answer
        end,
    },
    ['protection.exceptions'] = {
        permission = 'protection.view',
        run = function()
            local list = {}
            for _, e in pairs(Exceptions.list) do
                local players = {}
                for i, player in ipairs(e.players) do
                    players[i] = Identity.masked(player.identifier)
                    players[i].name = player.name
                end
                list[#list + 1] = {
                    id = e.id, kind = e.kind, kindText = Exceptions.kinds[e.kind], label = e.label, reason = e.reason, by = e.createdName, at = e.createdAt,
                    ['until'] = e.expiresAt, players = players, ban = e.ban > 0 and ('B%d'):format(e.ban) or nil,
                }
            end
            table.sort(list, function(a, b) return a.id > b.id end)
            return list
        end,
    },
    ['protection.settings'] = {
        permission = 'settings.manage',
        run = function()
            local list = {}
            for i, s in ipairs(Settings.list) do
                list[i] = { name = s.name, kind = s.kind, label = s.label, help = s.help, value = Settings.values[s.name], standard = s.standard, min = s.min, max = s.max, choices = s.choices }
            end
            return list
        end,
    },
}

function Staff.read(src, topic, args)
    src = validSource(src)
    local read = READS[topic]
    if not src or not read then return false, 'This page does not exist.', 'failed' end
    local access, message, why = enter(src, topic, read.permission, 40)
    if not access then return false, message, why end
    if read.args and not read.args(args) or not read.args and args ~= nil then
        Guard.forged(src, topic, 'wrong data')
        return false, 'This request was not valid.', 'failed'
    end
    local worked, value, problem, reason = pcall(read.run, src, args, access)
    if not worked then
        Log.warn(('%s could not be read: %s'):format(topic, value))
        return false, 'The database did not answer.', 'failed'
    end
    if value == nil then return false, problem, reason or 'gone' end
    return true, value
end

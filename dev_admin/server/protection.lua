Protection = { checked = 0, refused = 0, secretChanged = false }

local HARD_STOP, LOOKUP, SAVE = 4000, 2000, 1000
local REUSE = 30000
local WEEK = 7 * 86400000

local answers = {}
local stops = {}

function Protection.mode()
    local value = GetConvar('dev_admin_protection', 'on'):lower()
    return (value == 'off' or value == 'accounts') and value or 'on'
end

local function exempt(identifiers)
    for _, identifier in ipairs(identifiers) do
        if IsPrincipalAceAllowed(('identifier.%s'):format(identifier), 'dev_admin.protection.exempt') then return true end
    end
    return false
end

local function trouble(problem)
    if not oncePer('database', 600000) then return end
    Log.warn(('The connection check could not use the database: %s'):format(problem))
    Alerts.staff('Database problem', 'Known bans still work from memory. New attempts may not be saved.', 'error')
    Alerts.log('admin_log', { action = 'Database problem', reason = 'Known bans still work from memory. New attempts may not be saved.', level = 'error' })
end

local function facts(person, known)
    return {
        matches = Bans.matches(person, known.history),
        pass = Exceptions.of(person.identifiers),
        network = Network.trusted(),
        shared = known.shared or {},
        ipAccounts = known.ipAccounts,
        vpn = known.vpn or { state = 'unknown' },
        new = known.history and known.history.new,
    }
end

local function examine(person)
    local known = {}
    local results = gather(LOOKUP, {
        function()
            known.history = Seen.history(person.account)
            local shared = {}
            for i, match in ipairs(Bans.matches(person)) do
                if i <= 5 and #match.tokens > 0 then shared[match.ban.id] = Seen.sharedTokens(match.ban, match.tokens, person.account) end
                if match.ipAt and not known.ipAccounts then known.ipAccounts = Seen.accountsOn(person.ip) end
            end
            known.shared = shared
        end,
        function()
            known.vpn = Exceptions.of(person.identifiers).vpn and { state = 'off' } or Vpn.check(person)
        end,
    })
    for _, result in pairs(results) do
        if not result.ok then trouble(result.value) end
    end
    if not results[1] then trouble('It did not answer in time') end
    return { history = known.history, shared = known.shared, ipAccounts = known.ipAccounts, vpn = known.vpn }
end

local function brake(person)
    local s, time, count = Settings.values, nowMs(), 0
    stops[person.account or person.name] = time
    for account, at in pairs(stops) do
        if time - at > s.brakeMinutes * 60000 then stops[account] = nil else count = count + 1 end
    end
    if count < s.brakePlayers or s.testMode then return end
    stops = {}
    if not pcall(Settings.set, 'testMode', true, 'dev_admin') then Settings.apply('testMode', true) end
    Bans.version = Bans.version + 1
    TriggerEvent('dev_admin:changed', 'protection.overview')
    Log.warn('The safety brake switched test mode on, because regular players were refused.')
    Alerts.owners('Safety brake: test mode is on',
        ('%d regular players were refused within %d minutes, so protection only watches now. Bans on accounts still work. Look at the newest cases before you switch test mode off.'):format(count, s.brakeMinutes))
end

local function save(person, verdict, enforced)
    local ok, saved = pcall(function()
        local id, new, status = Attempts.save(person, verdict, enforced)
        return { id = id, new = new, status = status }
    end)
    if ok then return saved end
    trouble(saved)
    return { id = 0, new = oncePer(('unsaved %s'):format(person.account or person.name), 3600000) }
end

local function learn(person, verdict, saved)
    if not verdict.link or saved.id == 0 or Settings.values.testMode then return end
    local linked, why = Bans.learn(verdict.ban, person, saved.id)
    if linked then Attempts.markLinked(saved.id) end
    if why == 'full' and oncePer(('full %d'):format(verdict.ban.id), 86400000) then
        Alerts.owners('Too many accounts linked to one ban',
            ('Ban B%d of %s already has %d linked accounts. Nothing more is linked until someone checks its cases.'):format(verdict.ban.id, verdict.ban.name, Bans.linked(verdict.ban)))
    end
end

local function finish(person, verdict, enforced, known, saved)
    if verdict.decision ~= 'allow' then
        saved = saved or save(person, verdict, enforced)
        local ok, problem = pcall(learn, person, verdict, saved)
        if not ok then trouble(problem) end
        if saved.new then Attempts.announce(saved.id, person, verdict, enforced) end
    end
    local ok, problem = pcall(Seen.save, person, not enforced, verdict.decision == 'allow' or verdict.decision == 'flag')
    if not ok then trouble(problem) end
    if enforced and verdict.why ~= 'ban' and known and known.history and Seen.isRegular(known.history) then brake(person) end
    Network.evaluate()
    return saved
end

local function connect(person, answer)
    local mode, started = Protection.mode(), GetGameTimer()
    if mode == 'off' then return answer() end
    if exempt(person.identifiers) then
        answer()
        Database.record({ actor = { id = person.account or 'unknown', name = person.name }, action = 'Joined with the emergency pass' })
        return
    end
    for _ = 1, 20 do
        if Bans.loaded then break end
        Wait(100)
    end
    if not Bans.loaded then
        answer()
        return trouble('The ban list could not be loaded yet')
    end

    Protection.checked = Protection.checked + 1
    local banned, via = Bans.direct(person.identifiers)
    if banned then
        Protection.refused = Protection.refused + 1
        answer(Messages.ban(banned))
        local key = ('ban|%s'):format(person.account or person.name)
        if answers[key] and started - answers[key].at < REUSE then return end
        answers[key] = { at = started }
        finish(person, Rules.decide({ direct = banned, via = via }), true)
        return
    end
    if mode == 'accounts' then return answer() end

    Network.observe(person)
    local key = ('%s|%s|%s'):format(person.account or '', person.ip or '', table.concat(person.tokens))
    local before = answers[key]
    if before and before.version == Bans.version and started - before.at < REUSE then return answer(before.text) end

    SetTimeout(HARD_STOP, function()
        if not answer(nil, true) then return end
        local ok, verdict = pcall(Rules.decide, facts(person, {}), Settings.values)
        local refuse = ok and (verdict.decision == 'block' or verdict.decision == 'hold') and not Settings.values.testMode
        answer(refuse and Messages.refusal(verdict) or nil)
    end)

    local known = examine(person)
    local verdict = Rules.decide(facts(person, known), Settings.values)
    local refuse = verdict.decision == 'block' or verdict.decision == 'hold'
    local enforced = refuse and not Settings.values.testMode
    local saved, text
    if enforced then
        Protection.refused = Protection.refused + 1
        local result = gather(SAVE, { function() return save(person, verdict, enforced) end })[1]
        saved = result and result.ok and result.value or nil
        text = Messages.refusal(verdict, saved and saved.id > 0 and saved.id or nil, saved and saved.status)
    end
    answer(text)
    finish(person, verdict, enforced, known, saved)
    answers[key] = { text = text, at = started, version = Bans.version }
end

AddEventHandler('playerConnecting', function(name, _, deferrals)
    local src = source
    deferrals.defer()
    local collected, person = pcall(Identity.collect, src, name)
    local open = true
    local function answer(text, ask)
        if ask or not open then return open end
        open = false
        if text then deferrals.done(text) else deferrals.done() end
        return true
    end
    Wait(0)
    if not collected then
        answer()
        return Log.warn(('A connection could not be checked: %s'):format(person))
    end
    deferrals.update('Checking your connection...')
    local worked, problem = pcall(connect, person, answer)
    if worked then return end
    Log.warn(('A connection check stopped with an error: %s'):format(problem))
    local ok, banned = pcall(Bans.direct, person.identifiers)
    answer(ok and banned and Protection.mode() ~= 'off' and Messages.ban(banned) or nil)
end)

local function checkSecret()
    local mark = Identity.hash('check', 'secret')
    Protection.secretChanged = false
    if not mark then return end
    local saved = Settings.state('secret')
    if not saved or saved == '' or saved == mark then
        Settings.remember('secret', mark)
        Settings.remember('secretNew', '')
        return
    end
    Protection.secretChanged = true
    if Settings.state('secretNew') ~= mark then
        Settings.remember('secretNew', mark)
        Settings.remember('secretSince', tostring(nowMs()))
    elseif nowMs() - (tonumber(Settings.state('secretSince')) or 0) > Settings.values.retentionDays * 86400000 then
        Settings.remember('secret', mark)
        Settings.remember('secretNew', '')
        Protection.secretChanged = false
    end
end

local REASONS = { evasion = 'ban evasion', match = 'needs review', vpn = 'VPN or proxy', hosting = 'hosting company' }

local function remind()
    if not Settings.values.testMode or (Settings.state('testReminded') or '') ~= '' then return end
    local since = tonumber(Settings.state('testSince')) or nowMs()
    if nowMs() - since < WEEK then return end
    local asked, status = Access.ask('getStatus')
    if not asked or type(status) ~= 'table' or status.discord ~= 'online' then return end
    local rows = Database.query("SELECT id, name, why FROM dev_admin_attempts WHERE state = 'test' AND last_at >= ? ORDER BY last_at DESC LIMIT 200", { math.floor(since) })
    local list = {}
    for i = 1, math.min(#rows, 8) do list[i] = ('R%d %s (%s)'):format(rows[i].id, rows[i].name, REASONS[rows[i].why] or rows[i].why) end
    local text = #rows == 0 and 'Nobody would have been refused.' or ('%d connections would have been refused or held: %s%s.'):format(#rows, table.concat(list, ', '), #rows > 8 and ' and more' or '')
    Settings.remember('testReminded', 'yes')
    Alerts.owners('Ban protection is still in test mode', ('It has been on for 7 days. %s Test mode stays on until an Owner switches it off.'):format(text))
end

local function every(ms, name, work)
    CreateThread(function()
        while true do
            local ok, problem = pcall(work)
            if not ok then Log.warn(('%s did not finish: %s'):format(name, problem)) end
            Wait(ms)
        end
    end)
end

function Protection.start()
    Identity.loadSecret()
    Vpn.load()
    Database.update("UPDATE dev_admin_punishments SET state = 'failed' WHERE state = 'new'")
    Settings.load()
    Network.load()
    Exceptions.load()
    Attempts.load()
    Vpn.loadCache()
    Bans.load()
    checkSecret()
    every(60000, 'Ending old bans and exceptions', function()
        Bans.sweep()
        Exceptions.sweep()
        Attempts.sweep()
        Vpn.sweep()
        for key, entry in pairs(answers) do
            if GetGameTimer() - entry.at >= REUSE then answers[key] = nil end
        end
    end)
    every(3600000, 'Deleting old records', function()
        Seen.cleanUp()
        Bans.cleanUp()
        remind()
    end)
    Network.evaluate()
end

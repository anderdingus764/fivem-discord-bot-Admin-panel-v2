Notices = { list = {} }
Session = {}

local HOUR, DAY = 3600000, 86400000
local granted = {}
local number = 0

function Notices.add(src, notice)
    number = number + 1
    notice.id, notice.at = ('n%d'):format(number), nowMs()
    local list = Notices.list[src] or {}
    table.insert(list, 1, notice)
    list[31] = nil
    Notices.list[src] = list
    Live.touch('session', src)
end

function Notices.report(report)
    local title, text = ('New report %d'):format(report.id), ('%s: %s'):format(cleanText(report.reporter, 40), cleanText(report.category, 40))
    for src, person in pairs(People.online) do
        local access = person.rank and Access.staff(src)
        if access and Panel.onDuty(access) and Access.can(src, 'reports.view') then
            Notices.add(src, { title = title, text = text, tone = 'warn', report = report.id })
            TriggerClientEvent('dev_admin:alert', src, { id = ('r%d'):format(report.id), kind = 'report', title = title, text = text, report = report.id, player = validSource(report.player), seconds = 15 })
        end
    end
end

function Notices.reportOver(id)
    for src, person in pairs(People.online) do
        if person.rank then TriggerClientEvent('dev_admin:alertOver', src, id) end
    end
end

function Session.permissions(src)
    local kept = granted[src]
    if kept and GetGameTimer() - kept.at < 30000 then return kept.list end
    local list = {}
    for _, permission in ipairs(Permissions) do
        if Access.can(src, permission.name) then list[#list + 1] = permission.name end
    end
    granted[src] = { at = GetGameTimer(), list = list }
    return list
end

function Session.changed(src)
    if src then granted[src] = nil else granted = {} end
    Live.touch('session', src)
end

function Session.forget(src)
    granted[src], Notices.list[src] = nil, nil
end

local function serverName()
    if Config.serverName ~= '' then return cleanText(Config.serverName, 60) end
    local name = cleanText(GetConvar('sv_projectName', ''), 60)
    return name ~= '' and name or 'Server'
end

Panel.topics.session = {
    always = true,
    every = 5,
    run = function(src, _, access, message)
        local tools, speed = Tools.value(src)
        local spec = Spectate.active[src]
        local value = {
            connected = access ~= nil, message = message, name = playerName(src), rank = access and access.rank or 'helper', permissions = access and Session.permissions(src) or {},
            duty = { on = false, idle = false, paused = false },
            server = { name = serverName(), online = People.total(), slots = GetConvarInt('sv_maxclients', 48), startedAt = (nowMs() - GetGameTimer()) // 10000 * 10000 },
            openReports = 0, notices = Notices.list[src] or {},
            limits = { revive = Moves.reviveProblem(), world = World.problem(), cars = Cars.problem() },
            tools = { on = tools, speed = speed, spectating = spec and { id = spec.target, name = spec.name } or nil },
        }
        if not access then return value end
        local duty = type(access.duty) == 'table' and access.duty or {}
        value.duty = { on = Panel.onDuty(access), startedAt = duty.startedAt, idle = duty.idle == true, paused = duty.paused == true, emergency = access.emergency == true or nil }
        if Access.can(src, 'reports.view') then
            Reports.open(src)
            value.openReports = Reports.count
        end
        return value
    end,
}

local changing = {}

Panel.calls['duty.set'] = {
    permission = 'open',
    offDuty = true,
    safe = function() return true end,
    fields = { on = 'boolean' },
    limit = 6,
    run = function(src, args, access)
        if access.emergency then return nil, 'Emergency access has no duty hours.' end
        if changing[src] then return nil, 'This is still running.' end
        changing[src] = true
        local answer = promise.new()
        Access.request(args.on and 'clockOn' or 'clockOff', function(ok, value) answer:resolve({ ok = ok, value = value }) end, src)
        local result = Citizen.Await(answer)
        changing[src] = nil
        if not result.ok then return nil, result.value end
        if args.on then return 'You\'re on duty.' end
        Panel.release(src)
        return 'You are off duty. All staff tools are off.'
    end,
}

Panel.topics.me = {
    permission = 'open',
    every = 60,
    run = function(src, _, access)
        local value = { access = Access.tools(src) }
        if not access.linked then return value end
        local answer = promise.new()
        Access.request('getDutyHours', function(ok, hours) answer:resolve({ ok = ok, value = hours }) end, src)
        local result = Citizen.Await(answer)
        if not result.ok or type(result.value) ~= 'table' then return value end
        value.hours = {}
        for _, name in ipairs({ 'week', 'month', 'total' }) do
            local part = result.value[name] or {}
            value.hours[name] = { total = part.total or 0, idle = part.idle or 0 }
        end
        return value
    end,
}
local graph = { at = -math.huge, points = {} }

local function history()
    if GetGameTimer() - graph.at < 600000 then return graph.points end
    local now = nowMs()
    local from, step = now - 12 * HOUR, 600000
    local rows = People.ready and Database.query('SELECT joined_at, seen_at, left_at FROM dev_admin_sessions WHERE seen_at >= ?', { from }) or {}
    local points = {}
    if #rows > 0 then
        for i = 0, 71 do
            local at, n = from + i * step, 0
            for _, row in ipairs(rows) do
                local last = row.left_at > 0 and row.left_at or now
                if row.joined_at <= at and last >= at then n = n + 1 end
            end
            points[#points + 1] = { at = at, players = n }
        end
        while points[1] and points[1].players == 0 and points[2] and points[2].players == 0 do table.remove(points, 1) end
    end
    graph.at, graph.points = GetGameTimer(), points
    return points
end

local KIND = { warn = 'Warning', kick = 'Kick', ban = 'Ban' }

local function marks(open, resolved)
    local from, list = nowMs() - 12 * HOUR, {}
    for _, reports in ipairs({ open, resolved }) do
        for _, report in ipairs(reports) do
            if report.createdAt >= from then list[#list + 1] = { at = report.createdAt, kind = 'report', text = ('Report %d: %s'):format(report.id, report.category), report = report.id } end
        end
    end
    for _, row in ipairs(Database.query('SELECT kind, created_at, expires_at FROM dev_admin_punishments WHERE created_at >= ? ORDER BY id DESC LIMIT 60', { from })) do
        local text = KIND[row.kind] or 'Punishment'
        if row.kind == 'ban' then
            local days = row.expires_at > 0 and math.floor((row.expires_at - row.created_at) / DAY + 0.5) or 0
            text = row.expires_at == 0 and 'Permanent ban' or days > 0 and ('Ban, %s'):format(Panel.plural(days, 'day')) or 'Ban, under a day'
        end
        list[#list + 1] = { at = row.created_at, kind = 'punishment', text = text }
    end
    local started = nowMs() - GetGameTimer()
    if started >= from then list[#list + 1] = { at = started // 10000 * 10000, kind = 'restart', text = 'Server start' } end
    return list
end

local function attention(src, waiting)
    local list, now = {}, nowMs()
    for _, report in ipairs(waiting) do
        local reporter = validSource(report.player)
        list[#list + 1] = {
            id = ('r%d'):format(report.id), tone = now - report.createdAt > 600000 and 'bad' or 'warn', title = ('Report %d is not claimed'):format(report.id),
            detail = ('%s from %s'):format(report.category, report.reporter), since = report.createdAt, report = report.id, player = reporter and People.online[reporter] and reporter or nil, claimable = true,
        }
    end
    if Access.can(src, 'protection.view') then
        local n = Database.query("SELECT COUNT(*) AS n FROM dev_admin_attempts WHERE state = 'open' AND decision = 'hold'")[1].n
        if n > 0 then list[#list + 1] = { id = 'held', tone = 'warn', title = ('%s for review'):format(n == 1 and '1 connection waits' or ('%d connections wait'):format(n)), detail = 'Ban protection held them back', page = 'protection' } end
    end
    if Access.can(src, 'players.view') then
        local warned, slow = {}, nil
        for id, person in pairs(People.online) do
            if person.fresh >= 2 then warned[#warned + 1] = person end
            local ping = GetPlayerPing(tostring(id))
            if ping > 180 and (not slow or ping > slow.ping) then slow = { person = person, ping = ping } end
        end
        table.sort(warned, function(a, b)
            if a.fresh == b.fresh then return a.src < b.src end
            return a.fresh > b.fresh
        end)
        for i = 1, math.min(3, #warned) do
            local person = warned[i]
            list[#list + 1] = { id = ('p%d'):format(person.src), tone = 'warn', title = ('%s has %d warnings'):format(person.name, person.fresh), detail = 'All in the last 7 days, and online now', player = person.src }
        end
        if slow then list[#list + 1] = { id = ('l%d'):format(slow.person.src), tone = 'plain', title = ('%s has a bad connection'):format(slow.person.name), detail = 'Ping above 180 ms', player = slow.person.src } end
    end
    return list
end

Panel.topics.dashboard = {
    permission = 'dashboard.view',
    every = 10,
    run = function(src)
        local staff, reports = {}, Access.can(src, 'reports.view')
        for id, person in pairs(People.online) do
            local access = person.rank and Access.staff(id)
            local duty = access and access.duty
            if duty and duty.on then staff[#staff + 1] = { name = person.name, rank = access.rank, since = duty.startedAt or nowMs(), idle = duty.idle == true } end
        end
        table.sort(staff, function(a, b)
            if a.since == b.since then return a.name < b.name end
            return a.since < b.since
        end)
        local open, resolved = {}, {}
        if reports then open, resolved = Reports.recent(src) end
        local waiting = {}
        for i = #open, 1, -1 do
            if open[i].status == 'open' then waiting[#waiting + 1] = open[i] end
        end
        local rows = {}
        for i, report in ipairs(waiting) do rows[i] = Reports.row(report, src) end
        local points = {}
        for i, point in ipairs(history()) do points[i] = point end
        points[#points + 1] = { at = nowMs() // 60000 * 60000, players = People.total() }
        local actions
        if Access.can(src, 'logs.view') then
            actions = History.entries(Database.query([[SELECT id, created_at, actor_name, actor_rank, target_id, target_name, action, result, reason, before_value, after_value
              FROM dev_admin_actions WHERE result = 'done' AND kind <> 'server' AND actor_rank <> '' ORDER BY id DESC LIMIT 30]]))
        end
        return {
            onDuty = #staff, oldestOpen = waiting[1] and waiting[1].createdAt or nil, history = points, marks = marks(open, resolved), attention = attention(src, waiting),
            actions = actions, staff = Access.can(src, 'staff.view') and staff or nil, reports = rows,
        }
    end,
}

local function words(name)
    return (' %s '):format(name:lower():gsub('[\1-\47\58-\64\91-\96\123-\127]+', ' '))
end

local function sameName(shown, known)
    local match
    for name, value in pairs(known) do
        if name == shown:lower() then return value end
        if utf8.len(name) >= 3 and words(name):match('%S') and words(shown):find((words(name):gsub('%s+', ' ')), 1, true) then
            if match then return nil end
            match = value
        end
    end
    return match
end

Panel.topics.staff = {
    permission = 'staff.view',
    every = 30,
    args = function(v) return v == 7 or v == 30 end,
    run = function(_, days)
        local answer = promise.new()
        Access.request('getStaffActivity', function(ok, value) answer:resolve({ ok = ok, value = value }) end, days)
        local result = Citizen.Await(answer)
        if not result.ok or type(result.value) ~= 'table' then return nil, type(result.value) == 'string' and result.value or 'The hours could not be read.', 'failed' end
        local counts, byIdentity, byName = nil, {}, {}
        counts = Database.query([[SELECT actor_id, actor_name, COUNT(*) AS n, COUNT(CASE WHEN kind = 'reports' AND action = 'resolved' THEN 1 END) AS reports
          FROM dev_admin_actions WHERE created_at >= ? AND actor_rank <> '' AND result = 'done' GROUP BY actor_id, actor_name]], { nowMs() - days * DAY })
        for _, row in ipairs(counts) do
            local one = byIdentity[row.actor_id] or { n = 0, reports = 0 }
            one.n, one.reports = one.n + row.n, one.reports + row.reports
            byIdentity[row.actor_id], byName[row.actor_name:lower()] = one, one
            one.name = row.actor_name
        end
        local here, hereByName = {}, {}
        for id, person in pairs(People.online) do
            local access = person.rank and Access.staff(id)
            if access and access.duty and access.duty.on then here[person.identity], hereByName[person.name:lower()] = access.duty, access.duty end
        end
        local list = {}
        for _, row in ipairs(result.value) do
            local identity = type(row.identity) == 'string' and row.identity or nil
            local name = cleanText(row.name, 64)
            local did = identity and byIdentity[identity] or not identity and sameName(name, byName) or nil
            local duty = identity and here[identity] or not identity and sameName(name, hereByName) or nil
            local idle = row.idle or 0
            list[#list + 1] = {
                name = name, rank = Panel.level(row.rank) > 0 and row.rank or nil, on = row.onDuty == true, idle = duty and duty.idle == true or false, since = row.onDuty and duty and duty.startedAt or nil,
                active = math.max(0, (row.total or 0) - idle), away = idle, shifts = row.shifts or 0, actions = did and did.n or (identity and 0) or nil,
                reports = did and did.reports or (identity and 0) or nil, lastSeen = row.lastSeenAt, logName = did and did.name or nil,
            }
        end
        return list
    end,
}

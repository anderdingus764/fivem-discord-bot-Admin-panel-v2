Reports = { count = 0 }

local PERMISSION = 'dev_discord.reports.handle'
local KEEP = 60000
local cache = { open = nil, resolved = nil }
local version = 0
local known, told, since = {}, {}, nowMs()

local function mayHandle(src)
    local ok, answer = Access.ask('hasPermission', src, PERMISSION)
    return ok and answer == true
end

local function request(name, ...)
    local answer = promise.new()
    Access.request(name, function(ok, value) answer:resolve({ ok = ok, value = value }) end, ...)
    local result = Citizen.Await(answer)
    return result.ok, result.value
end

local function fetch(src, status)
    local kept = cache[status]
    if kept and kept.version == version and GetGameTimer() - kept.at < KEEP then return kept.list end
    local started, list, before = version, {}, nil
    for _ = 1, status == 'open' and 4 or 2 do
        local ok, batch = request('getReports', src, { status = status, before = before })
        if not ok then return nil, batch end
        for _, row in ipairs(batch) do list[#list + 1] = row end
        if #batch < 25 then break end
        before = batch[#batch].id
    end
    cache[status] = { version = started, at = GetGameTimer(), list = list }
    if status == 'open' then
        if Reports.count ~= #list then
            Reports.count = #list
            Live.touch('session')
        end
    end
    return list
end

local function optional(text)
    return type(text) == 'string' and text ~= '' and text or nil
end

function Reports.row(report, src)
    local me = People.online[src]
    local claimed = optional(report.claimedBy)
    local mine = report.claimedByMe
    if mine == nil then mine = claimed ~= nil and me ~= nil and claimed == me.name end
    local reporter = validSource(report.player)
    return {
        id = report.id, category = report.category, status = report.status, reporter = { id = reporter and People.online[reporter] and reporter or nil, name = report.reporter },
        description = report.description, claimedBy = claimed, claimedByMe = mine == true, createdAt = report.createdAt, closedAt = report.closedAt,
    }
end

local function involved(report)
    local list, used = {}, {}
    local text = type(report.involved) == 'string' and report.involved or ''
    if text == '' then return list end
    local function add(person)
        if not person or used[person] or #list >= 8 then return end
        used[person] = true
        list[#list + 1] = { id = People.id(person), name = person.name, character = person.character, online = person.src ~= nil, warnings = person.warnings }
    end
    for number in text:gmatch('%d+') do
        local id = #number <= 5 and tonumber(number) or 0
        local person = id > 0 and People.find(id)
        if person and person.joinedAt <= report.createdAt then add(person) end
    end
    local lower = text:lower()
    for _, person in pairs(People.online) do
        if (utf8.len(person.name) >= 3 and lower:find(person.name:lower(), 1, true)) or (utf8.len(person.character) >= 5 and lower:find(person.character:lower(), 1, true)) then add(person) end
    end
    return list
end

function Reports.open(src)
    if not mayHandle(src) then return {} end
    return fetch(src, 'open') or {}
end

function Reports.of(person, src)
    local list = {}
    if not mayHandle(src) then return list end
    for _, status in ipairs({ 'open', 'resolved' }) do
        for _, report in ipairs(fetch(src, status) or {}) do
            local named = false
            if person.src and validSource(report.player) == person.src then named = true
            elseif not report.player and report.reporter == person.name then named = true
            else
                for _, other in ipairs(involved(report)) do
                    if other.id == People.id(person) then named = true end
                end
            end
            if named then list[#list + 1] = Reports.row(report, src) end
        end
    end
    return list
end

function Reports.recent(src)
    if not mayHandle(src) then return {}, {} end
    return fetch(src, 'open') or {}, fetch(src, 'resolved') or {}
end

function Reports.marks()
    local byPlayer = {}
    for _, report in ipairs(cache.open and cache.open.list or {}) do
        local src = validSource(report.player)
        if src and (not byPlayer[src] or report.id < byPlayer[src]) then byPlayer[src] = report.id end
    end
    return byPlayer
end

Panel.topics.reports = {
    permission = 'reports.view',
    every = 20,
    run = function(src)
        if not mayHandle(src) then return nil, 'Your role can\'t handle reports in dev_discord.', 'denied' end
        local open, problem = fetch(src, 'open')
        if not open then return nil, problem, 'failed' end
        local resolved = fetch(src, 'resolved') or {}
        local list = {}
        for _, report in ipairs(open) do list[#list + 1] = Reports.row(report, src) end
        for _, report in ipairs(resolved) do list[#list + 1] = Reports.row(report, src) end
        return list
    end,
}

local function one(src, id)
    for _, status in ipairs({ 'open', 'resolved' }) do
        local list, problem = fetch(src, status)
        if not list then return nil, problem, 'failed' end
        for _, report in ipairs(list) do
            if report.id == id then return report end
        end
    end
    local ok, batch = request('getReports', src, { status = 'resolved', before = id + 1 })
    if ok and batch[1] and batch[1].id == id then return batch[1] end
    return nil, 'That report does not exist.', 'gone'
end

Panel.topics.report = {
    permission = 'reports.view',
    every = 20,
    args = function(v) return Panel.whole(v) and v > 0 and v < 999999999 end,
    run = function(src, id)
        if not mayHandle(src) then return nil, 'Your role can\'t handle reports in dev_discord.', 'denied' end
        local report, problem, why = one(src, id)
        if not report then return nil, problem, why end
        local value = Reports.row(report, src)
        value.resolution, value.involved, value.messages = optional(report.resolution), involved(report), {}
        value.involvedText = optional(report.involved)
        for i, message in ipairs(type(report.messages) == 'table' and report.messages or {}) do
            value.messages[i] = { id = i, at = message.at, from = message.staff and 'staff' or 'player', name = message.author, text = message.body }
        end
        return value
    end,
}

local function handle(name, action, fields, did, answer)
    Panel.calls[name] = {
        permission = 'reports.handle',
        fields = fields,
        run = function(src, args, access)
            if args.id > 999999999 then return nil, 'That report does not exist.', 'gone' end
            local text
            if fields.text then
                text = Panel.words(args.text, 2, 400)
                if not text then return nil, action == 'resolve' and 'Write what was done.' or 'Write a longer message.' end
            end
            local ok, problem = request('handleReport', src, args.id, action, text)
            if not ok then return nil, problem end
            version = version + 1
            Panel.record(src, access, { kind = 'reports', did = did, target = ('report %d'):format(args.id), reason = action ~= 'reply' and text or nil, quiet = true })
            return answer:format(args.id)
        end,
    }
end

handle('report.claim', 'claim', { id = 'id' }, 'claimed', 'Report %d is yours.')
handle('report.reply', 'reply', { id = 'id', text = 'text' }, 'answered', 'Sent.')
handle('report.resolve', 'resolve', { id = 'id', text = 'text' }, 'resolved', 'Report %d is resolved.')
handle('report.reopen', 'reopen', { id = 'id' }, 'reopened', 'Report %d is open again.')

local function anyHandler()
    for src, person in pairs(People.online) do
        if person.rank and Access.staff(src) and mayHandle(src) then return src end
    end
    return nil
end

local function lookForNew()
    local src = anyHandler()
    if not src then return end
    local list = fetch(src, 'open')
    if not list then return end
    local fresh, waiting = {}, {}
    for _, report in ipairs(list) do
        waiting[report.id] = report.status == 'open' or nil
        if not known[report.id] then
            known[report.id] = true
            if report.status == 'open' and report.createdAt >= since and nowMs() - report.createdAt < 120000 then fresh[#fresh + 1] = report end
        end
    end
    for id in pairs(told) do
        if not waiting[id] then
            told[id] = nil
            Notices.reportOver(id)
        end
    end
    for i = #fresh, 1, -1 do
        told[fresh[i].id] = true
        Notices.report(fresh[i])
    end
end

local looking, again = false, false

function Reports.changed()
    version = version + 1
    if looking then
        again = true
        return
    end
    looking = true
    CreateThread(function()
        repeat
            again = false
            local ok, problem = pcall(lookForNew)
            if not ok then Log.warn(('Reports could not be read: %s'):format(problem)) end
        until not again
        looking = false
        Live.touch('reports')
        Live.touch('report')
        Live.touch('dashboard')
        Live.touch('players')
        Live.touch('session')
    end)
end

AddEventHandler('dev_discord:reportsChanged', function() Reports.changed() end)
AddEventHandler('dev_discord:started', function() Reports.changed() end)

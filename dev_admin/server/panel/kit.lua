Panel = { calls = {}, topics = {} }

Panel.MISSING = 'This player is not on the server.'

local LEVELS = { helper = 1, moderator = 2, admin = 3, senior_admin = 4, owner = 5 }

function Panel.whole(value)
    return type(value) == 'number' and value == math.floor(value) and math.abs(value) < 2 ^ 52
end

local KINDS = {
    person = function(v) return Panel.whole(v) and v ~= 0 end,
    id = function(v) return Panel.whole(v) and v > 0 end,
    number = Panel.whole,
    text = function(v) return type(v) == 'string' and #v <= 4000 end,
    word = function(v) return type(v) == 'string' and #v <= 80 and v:match('^[%w_%-%.%[%]]+$') ~= nil end,
    boolean = function(v) return type(v) == 'boolean' end,
}

function Panel.fits(args, fields)
    if type(args) ~= 'table' then return false end
    for key in pairs(args) do
        if not fields[key] then return false end
    end
    for key, kind in pairs(fields) do
        local optional = kind:sub(1, 1) == '?'
        local value = args[key]
        if value == nil then
            if not optional then return false end
        elseif not KINDS[optional and kind:sub(2) or kind](value) then
            return false
        end
    end
    return true
end

function Panel.words(value, least, most)
    local text = cleanText(value, most)
    if utf8.len(text) < least then return nil end
    return text
end

function Panel.allowed(src, permission)
    if type(permission) ~= 'table' then return Access.can(src, permission) end
    for _, name in ipairs(permission) do
        if Access.can(src, name) then return true end
    end
    return false
end

function Panel.onDuty(access)
    return access.emergency == true or (type(access.duty) == 'table' and access.duty.on == true)
end

function Panel.level(rank)
    return LEVELS[rank or ''] or 0
end

function Panel.rankProblem(src, access, person)
    if person.src == src or (person.account ~= '' and People.online[src] and People.online[src].account == person.account) then return 'You can\'t do this to yourself.' end
    if person.src then
        local level, known = Access.level(person.src)
        if not known then return 'The role of this player can\'t be checked right now. Try again in a moment.' end
        if level >= access.level then return 'You can only act on lower ranks.' end
        return nil
    end
    local rows = Database.query("SELECT actor_rank FROM dev_admin_actions WHERE actor_id = ? AND actor_rank <> '' ORDER BY id DESC LIMIT 1", { person.identity })
    if rows[1] and Panel.level(rows[1].actor_rank) >= access.level then return 'This person was last seen here with your rank or a higher one.' end
    return nil
end

function Panel.record(src, access, entry)
    local target = entry.person and { id = entry.person.account ~= '' and entry.person.account or entry.person.identity, name = entry.person.name }
        or entry.target and { id = '', name = entry.target } or nil
    Database.record({
        actor = src, rank = access.rank, target = target, kind = entry.kind, action = entry.did, result = entry.result,
        reason = entry.reason, before = entry.before, after = entry.after,
    })
    if entry.quiet then return end
    Access.ask('log', {
        channel = entry.channel or 'admin_log', action = entry.title, actor = src, target = target and target.name or nil,
        reason = entry.reason, before = entry.before, after = entry.after, level = entry.level,
    })
end

function Panel.span(ms)
    local minutes = math.max(0, math.floor(ms / 60000))
    if minutes < 60 then return ('%d min'):format(minutes) end
    return ('%d h %d min'):format(minutes // 60, minutes % 60)
end

function Panel.plural(count, one)
    return ('%d %s%s'):format(count, one, count == 1 and '' or 's')
end

function Panel.point(src)
    local ped = GetPlayerPed(tostring(src))
    if not ped or ped == 0 or not DoesEntityExist(ped) then return nil end
    local at = GetEntityCoords(ped)
    return { x = at.x, y = at.y, z = at.z, h = GetEntityHeading(ped), bucket = GetPlayerRoutingBucket(tostring(src)) }, ped
end

function Panel.apart(a, b)
    return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2 + (a.z - b.z) ^ 2)
end

function Panel.waitFor(ms, check)
    local untilAt = GetGameTimer() + ms
    while true do
        if check() then return true end
        if GetGameTimer() >= untilAt then return false end
        Wait(100)
    end
end

function Panel.sorted(list, key, down)
    table.sort(list, function(a, b)
        if a[key] == b[key] then return tostring(a.id or a.name) < tostring(b.id or b.name) end
        if down then return a[key] > b[key] end
        return a[key] < b[key]
    end)
    return list
end

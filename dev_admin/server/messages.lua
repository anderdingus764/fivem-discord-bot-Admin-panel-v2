Messages = {}

local function plain(value, max)
    return (cleanText(value, max):gsub('[<>]', ''))
end

local function server()
    local name = plain(Config.serverName, 60)
    return name ~= '' and name or 'this server'
end

local function appeal()
    local link = plain(Config.appeal, 120)
    return link ~= '' and link or nil
end

local function join(lines)
    return table.concat(lines, '\n')
end

local function where(before)
    local link = appeal()
    return link and ('%s on our Discord: %s'):format(before, link) or ('%s on our Discord.'):format(before)
end

function Messages.ban(ban)
    local reason = plain(ban.reason, 300)
    return join({
        ('You are banned from %s.'):format(server()),
        ('Reason: %s'):format(reason ~= '' and reason or 'No reason given'),
        ('Ends: %s'):format(ban.expiresAt and dateText(ban.expiresAt) or 'Never'),
        ('Case: B%d'):format(ban.id),
        where('Appeal'),
    })
end

function Messages.hold(attempt, denied)
    local lines = { denied and 'Staff looked at your connection and did not approve it.' or 'Your connection needs a quick look from staff.' }
    if attempt then lines[#lines + 1] = ('Case: R%d'):format(attempt) end
    lines[#lines + 1] = where('Open a ticket' .. (attempt and ' with this case number' or ''))
    return join(lines)
end

function Messages.vpn(attempt)
    local lines = { 'We can\'t accept VPN or proxy connections. Turn it off and join again.' }
    if attempt then lines[#lines + 1] = ('Case: R%d'):format(attempt) end
    lines[#lines + 1] = where('Need one? Ask for an exception')
    return join(lines)
end

function Messages.refusal(verdict, attempt, status)
    if verdict.decision == 'hold' then return Messages.hold(attempt, status == 'denied') end
    if verdict.why == 'vpn' or verdict.why == 'hosting' then return Messages.vpn(attempt) end
    return Messages.ban(verdict.ban)
end

local LEVEL = { certain = 'Certain', high = 'High', medium = 'Medium', low = 'Low', very_low = 'Very low', service = 'From the VPN service', none = '' }
local WEAK = {
    old = 'The match is old, and home addresses change.',
    busy = 'Many accounts use this network.',
    mobile = 'It is a mobile network, which many people share.',
    vpn = 'It is a VPN address, which many people share.',
}
local KIND = { vpn = 'VPN', proxy = 'Proxy', tor = 'Tor' }

function Messages.confidence(level)
    return LEVEL[level] or ''
end

function Messages.explain(signals)
    local list = {}
    local function add(text, level, detail) list[#list + 1] = { text = text, confidence = LEVEL[level], detail = detail or '' } end
    if signals.direct then add(('Same %s account'):format(signals.direct), 'certain', 'This account belongs to the ban.') end
    if signals.tokens then
        local many = signals.tokens > 1
        add(('%d hardware %s'):format(signals.tokens, many and 'matches' or 'match'), many and 'high' or 'low', many and 'The PC looks like the one of the banned player.' or 'One match alone can be a coincidence.')
    end
    if signals.shared then add(('%d more hardware %s ignored'):format(signals.shared, signals.shared > 1 and 'matches' or 'match'), 'none', 'Many unrelated players have the same.') end
    if signals.ip then add('Same network', signals.weak and 'very_low' or 'low', WEAK[signals.weak or ''] or 'Family and roommates can share a network.') end
    if signals.range then add('Nearby network', 'very_low', 'Often just the same internet provider.') end
    if signals.past then add('Earlier link to the banned player', 'medium', 'This account was used with an account or PC of the banned player before.') end
    if signals.vpn then
        add(('%s connection'):format(KIND[signals.kind or ''] or 'VPN'), 'service', ('The VPN service is %d%% sure.'):format(signals.vpn == true and 0 or signals.vpn))
    end
    if signals.hosting then add('Address of a hosting company', 'service', 'Not every one of these is a VPN.') end
    if signals.unchecked then add('VPN check was not available', 'none', 'The service did not answer when this player joined.') end
    if signals.new then add('First visit of this account', 'none') end
    return list
end

function Messages.summary(signals)
    local parts = {}
    for _, item in ipairs(Messages.explain(signals)) do parts[#parts + 1] = item.text end
    return table.concat(parts, ', ')
end

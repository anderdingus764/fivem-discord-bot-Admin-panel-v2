Rules = {}

local WEIGHT = { allow = 0, flag = 1, hold = 2, block = 3 }
local DAY = 86400000

local function weakness(match, facts, s)
    if nowMs() - match.ipAt > s.ipMaxAgeDays * DAY then return 'old' end
    if (facts.ipAccounts or 0) > s.ipMaxAccounts then return 'busy' end
    if facts.vpn.mobile then return 'mobile' end
    if facts.vpn.state == 'anonymous' then return 'vpn' end
    return nil
end

local function judge(match, facts, s)
    local pass = facts.pass
    local tokens, shared = 0, 0
    for _, hash in ipairs(match.tokens) do
        if (facts.shared[match.ban.id] and facts.shared[match.ban.id][hash] or 0) >= s.sharedTokenAccounts then shared = shared + 1
        else tokens = tokens + 1 end
    end
    local ip = match.ipAt ~= nil and facts.network and not pass.network
    local weak = ip and weakness(match, facts, s) or nil
    local past = (match.past or match.oldTokens >= s.tokenMatches) and not pass.past
    local range = match.range and facts.network and not pass.network and not ip
    local r = { ban = match.ban, tokens = tokens, shared = shared, ip = ip, weak = weak, past = past, range = range, decision = 'allow', confidence = 'none' }

    if tokens >= s.tokenMatches then r.decision, r.confidence, r.link = 'block', 'high', true
    elseif ip and not weak and (tokens > 0 or past) then r.decision, r.confidence, r.link = 'block', 'high', true
    elseif ip and tokens > 0 then r.decision, r.confidence = 'hold', 'medium'
    elseif past then r.decision, r.confidence = s.pastLink, 'medium'
    elseif ip then r.decision, r.confidence = weak and 'flag' or s.sameIp, 'low'
    elseif tokens > 0 then r.decision, r.confidence = s.oneToken, 'low'
    elseif range then r.decision, r.confidence = s.nearIp, 'very_low' end
    if r.decision == 'off' then r.decision = 'allow' end
    return r
end

local function network(facts, s)
    local vpn = facts.vpn
    if facts.pass.vpn or not facts.network then return 'allow' end
    if vpn.state == 'anonymous' then
        if s.vpn == 'off' then return 'allow' end
        return vpn.confidence >= s.vpnConfidence and s.vpn or 'flag', 'vpn'
    end
    if vpn.state == 'hosting' then return s.hosting == 'off' and 'allow' or s.hosting, 'hosting' end
    if vpn.state == 'unknown' then return 'flag', 'unchecked' end
    return 'allow'
end

function Rules.decide(facts, s)
    if facts.direct then
        return {
            decision = 'block', why = 'ban', ban = facts.direct, confidence = 'certain', link = true,
            signals = { direct = Identity.name(facts.via) },
        }
    end

    local best
    for _, match in ipairs(facts.matches) do
        if not facts.pass.wrong[match.ban.id] then
            local r = judge(match, facts, s)
            if not best or WEIGHT[r.decision] > WEIGHT[best.decision] then best = r end
        end
    end
    local decision, why = network(facts, s)
    local signals = {}
    if best and best.decision ~= 'allow' then
        signals.tokens = best.tokens > 0 and best.tokens or nil
        signals.shared = best.shared > 0 and best.shared or nil
        signals.ip = best.ip or nil
        signals.weak = best.weak
        signals.past = best.past or nil
        signals.range = best.range or nil
    end
    if why then signals[why] = why == 'vpn' and facts.vpn.confidence or true end
    if facts.vpn.kind and why == 'vpn' then signals.kind = facts.vpn.kind end
    if facts.new then signals.new = true end

    if best and best.decision == 'block' then
        return { decision = 'block', why = 'evasion', ban = best.ban, confidence = best.confidence, link = true, signals = signals }
    end
    if WEIGHT[decision] >= 2 and (not best or WEIGHT[decision] > WEIGHT[best.decision]) then
        return { decision = decision, why = why, confidence = 'service', signals = signals, ban = best and best.decision ~= 'allow' and best.ban or nil }
    end
    if best and best.decision ~= 'allow' then
        return { decision = best.decision, why = 'match', ban = best.ban, confidence = best.confidence, signals = signals }
    end
    return { decision = decision, why = why or 'clean', confidence = why and 'service' or 'none', signals = signals }
end

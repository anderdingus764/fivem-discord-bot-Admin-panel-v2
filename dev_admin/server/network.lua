Network = { state = 'learning', reason = nil, accounts = 0, addresses = 0 }

local LAST = 20
local privateAt
local running, again = false, false

local EXPLAIN = {
    private = 'A player arrived from a private address, so the host seems to pass all traffic through its own machine.',
    crowd = 'One address belongs to more than half of the last players, so the host may be hiding the real addresses. On a small server it can also be one household.',
}

function Network.load()
    local saved = Settings.state('network')
    if saved == 'proven' or saved == 'unsafe' then Network.state = saved end
    Network.reason = Network.state == 'unsafe' and Settings.state('networkReason') or nil
end

function Network.trusted()
    return Network.state == 'proven' and Identity.canHash()
end

function Network.explain()
    return EXPLAIN[Network.reason or ''] or ''
end

local function set(state, reason)
    if Network.state == state and Network.reason == reason then return end
    local before = Network.state
    Network.state, Network.reason = state, reason
    Settings.remember('network', state)
    Settings.remember('networkReason', reason or '')
    Bans.version = Bans.version + 1
    TriggerEvent('dev_admin:changed', 'protection.overview')
    if state == 'unsafe' then
        Log.warn(('Network rules and the VPN check are off. %s'):format(Network.explain()))
        Alerts.owners('IP addresses look wrong', ('%s Network rules and the VPN check are off until the addresses look right again. Bans on accounts and hardware still work.'):format(Network.explain()))
    elseif state == 'proven' and before ~= 'proven' then
        Log.info('The server sees real player addresses. Network rules and the VPN check can work now.')
        Alerts.log('admin_log', { action = 'IP addresses confirmed', reason = 'The server sees real player addresses. Network rules and the VPN check are ready.' })
    end
end

local function evaluate()
    local counts, seen, accounts, addresses, top = {}, {}, 0, 0, 0
    for _, row in ipairs(Seen.newestAddresses()) do
        if accounts == LAST then break end
        if not seen[row.account] then
            seen[row.account] = true
            accounts = accounts + 1
            if not counts[row.value] then addresses = addresses + 1 end
            counts[row.value] = (counts[row.value] or 0) + 1
            top = math.max(top, counts[row.value])
        end
    end
    Network.accounts, Network.addresses = accounts, addresses
    local s = Settings.values
    local needed = Settings.state('networkOwner') == 'yes' and 10 or 5
    if privateAt and nowMs() - privateAt < 86400000 then return set('unsafe', 'private') end
    if accounts >= needed and top * 2 > accounts then return set('unsafe', 'crowd') end
    if accounts >= s.proofAccounts and addresses >= s.proofAddresses then return set('proven') end
    if Network.state == 'unsafe' and Settings.state('networkOwner') ~= 'yes' and accounts < 5 then set('learning') end
end

function Network.evaluate()
    if not Identity.canHash() then return end
    if running then
        again = true
        return
    end
    running = true
    repeat
        again = false
        local ok, problem = pcall(evaluate)
        if not ok then Log.warn(('The address check could not read the database: %s'):format(problem)) end
        Wait(500)
    until not again
    running = false
end

function Network.observe(person)
    if person.address and not person.address.public then
        privateAt = nowMs()
        set('unsafe', 'private')
    end
end

function Network.ownerTest(src, text)
    local own = Address.parse(GetPlayerEndpoint(tostring(src)))
    for i = 0, math.min(GetNumPlayerIdentifiers(tostring(src)) or 0, 32) - 1 do
        local ip = (GetPlayerIdentifier(tostring(src), i) or ''):match('^ip:(.+)$')
        if ip then own = Address.parse(ip) or own end
    end
    local typed = Address.parse(text)
    if not typed or not typed.public then return nil end
    if not own or own.exact ~= typed.exact then return false end
    privateAt = nil
    Settings.remember('networkOwner', 'yes')
    set('proven')
    return true
end

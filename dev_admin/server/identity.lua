Identity = {}

local NAMES = { license = 'Rockstar', license2 = 'Rockstar', fivem = 'Cfx.re', discord = 'Discord', steam = 'Steam', xbl = 'Xbox', live = 'Microsoft' }
local ORDER = { 'license', 'license2', 'fivem', 'discord', 'steam', 'xbl', 'live' }
local STRICT = {
    license = function(v) return #v == 40 and v:match('^%x+$') end,
    license2 = function(v) return #v == 40 and v:match('^%x+$') end,
    fivem = function(v) return #v <= 10 and v:match('^%d+$') end,
    discord = function(v) return #v >= 17 and #v <= 20 and v:match('^%d+$') end,
    steam = function(v) return #v == 15 and v:match('^1100001%x+$') end,
    xbl = function(v) return #v >= 14 and #v <= 20 and v:match('^%d+$') end,
    live = function(v) return #v >= 14 and #v <= 20 and v:match('^%d+$') end,
}

local sign
local secretProblem = 'The line for dev_admin_hash_secret is missing.'

function Identity.loadSecret()
    local secret = GetConvar('dev_admin_hash_secret', '')
    sign = nil
    if secret == '' then
        secretProblem = 'The line for dev_admin_hash_secret is missing.'
    elseif #secret < 32 then
        secretProblem = 'dev_admin_hash_secret is shorter than 32 signs.'
    elseif secret:match('^[A-Z_]+$') or secret:upper():find('RANDOM', 1, true) then
        secretProblem = 'dev_admin_hash_secret still contains the example text.'
    else
        sign, secretProblem = Crypto.hmac(secret), nil
    end
    return sign ~= nil
end

function Identity.secretProblem()
    return secretProblem
end

function Identity.canHash()
    return sign ~= nil
end

function Identity.hash(kind, value)
    return sign and sign(('%s|%s'):format(kind, value)):sub(1, 40) or nil
end

function Identity.kind(identifier)
    local kind = type(identifier) == 'string' and identifier:match('^(%w+):') or nil
    return kind and NAMES[kind] and kind or nil
end

function Identity.name(identifier)
    return NAMES[Identity.kind(identifier) or ''] or 'Unknown'
end

function Identity.normal(value, strict)
    if type(value) ~= 'string' or #value > 80 then return nil end
    local kind, rest = value:lower():match('^%s*(%w+):(%w+)%s*$')
    if not kind or not NAMES[kind] then return nil end
    if strict and not STRICT[kind](rest) then return nil end
    return ('%s:%s'):format(kind, rest)
end

function Identity.masked(identifier)
    return { kind = Identity.name(identifier), masked = ('...%s'):format(tostring(identifier):sub(-4)) }
end

function Identity.account(identifiers)
    for _, kind in ipairs(ORDER) do
        for _, identifier in ipairs(identifiers) do
            if identifier:match('^(%w+):') == kind then return identifier end
        end
    end
    return nil
end

function Identity.hashTokens(raw)
    local list, known = {}, {}
    if not sign or type(raw) ~= 'table' then return list end
    for i = 1, math.min(#raw, 64) do
        local token = raw[i]
        if type(token) == 'string' and #token <= 200 and token:match('^%x+:%x+$') then
            local hash = Identity.hash('token', token:lower())
            if not known[hash] then
                known[hash] = true
                list[#list + 1] = hash
            end
        end
    end
    return list
end

function Identity.collect(src, name)
    local id = tostring(src)
    local person = { src = src, name = cleanText(name or GetPlayerName(id), 64), identifiers = {}, tokens = {} }
    if person.name == '' then person.name = 'Unknown' end
    local address
    for i = 0, math.min(GetNumPlayerIdentifiers(id) or 0, 32) - 1 do
        local value = GetPlayerIdentifier(id, i)
        local ip = type(value) == 'string' and value:match('^ip:(.+)$')
        if ip then
            address = Address.parse(ip)
        else
            local identifier = Identity.normal(value)
            if identifier then person.identifiers[#person.identifiers + 1] = identifier end
        end
    end
    person.address = address or Address.parse(GetPlayerEndpoint(id))
    person.account = Identity.account(person.identifiers)

    if sign then
        local raw = {}
        for i = 0, math.min(GetNumPlayerTokens(id) or 0, 64) - 1 do raw[#raw + 1] = GetPlayerToken(id, i) end
        person.tokens = Identity.hashTokens(raw)
        if person.address and person.address.public then
            person.ip = Identity.hash('ip', person.address.exact)
            person.range = Identity.hash('range', person.address.near)
        end
    end
    return person
end

function Identity.online(identifiers)
    local wanted, found = {}, {}
    for _, identifier in ipairs(identifiers) do wanted[identifier] = true end
    for _, id in ipairs(GetPlayers()) do
        for i = 0, math.min(GetNumPlayerIdentifiers(id) or 0, 32) - 1 do
            local identifier = Identity.normal(GetPlayerIdentifier(id, i))
            if identifier and wanted[identifier] then
                found[#found + 1] = validSource(id)
                break
            end
        end
    end
    return found
end

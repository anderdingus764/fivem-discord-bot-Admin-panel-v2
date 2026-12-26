Settings = { values = {}, loaded = false }

Settings.list = {
    { name = 'testMode', kind = 'switch', standard = true, label = 'Test mode', help = 'Only bans on the account itself refuse anyone. Every other rule writes down what it would have done.' },
    { name = 'tokenMatches', kind = 'number', standard = 2, min = 2, max = 10, label = 'Hardware matches that block', help = 'This many matching hardware IDs count as the same PC.' },
    { name = 'oneToken', kind = 'choice', standard = 'flag', choices = { 'flag', 'off' }, label = 'Fewer hardware matches than that', help = 'What happens when some hardware IDs match, but not enough.' },
    { name = 'sharedTokenAccounts', kind = 'number', standard = 4, min = 3, max = 50, label = 'Ignore hardware IDs seen on this many other accounts', help = 'Hardware IDs that many unrelated players have say nothing about one person.' },
    { name = 'sameIp', kind = 'choice', standard = 'hold', choices = { 'hold', 'flag' }, label = 'Same network only', help = 'Family, roommates and schools can share one network.' },
    { name = 'ipMaxAgeDays', kind = 'number', standard = 30, min = 1, max = 365, label = 'Days until a network match gets weaker', help = 'Home addresses change. An older match is only flagged.' },
    { name = 'ipMaxAccounts', kind = 'number', standard = 6, min = 2, max = 100, label = 'Accounts on one network until a match gets weaker', help = 'A network with more accounts than this is probably shared.' },
    { name = 'nearIp', kind = 'choice', standard = 'flag', choices = { 'flag', 'off' }, label = 'Nearby network only', help = 'This never refuses anyone.' },
    { name = 'pastLink', kind = 'choice', standard = 'hold', choices = { 'hold', 'flag' }, label = 'Earlier link only', help = 'The account was used with an account or PC of the banned player before.' },
    { name = 'maxLinks', kind = 'number', standard = 25, min = 5, max = 200, label = 'Most accounts linked to one ban', help = 'After this many, nothing more is linked and Owners are told.' },
    { name = 'vpn', kind = 'choice', standard = 'block', choices = { 'block', 'flag', 'off' }, label = 'VPN or proxy', help = 'Players with an exception always get in.' },
    { name = 'vpnConfidence', kind = 'number', standard = 85, min = 50, max = 100, label = 'How sure the VPN service must be', help = 'In percent. Below this the connection is only flagged.' },
    { name = 'hosting', kind = 'choice', standard = 'flag', choices = { 'block', 'hold', 'flag', 'off' }, label = 'Hosting company', help = 'Not everyone who connects through a hosting company uses a VPN.' },
    { name = 'approveHours', kind = 'number', standard = 24, min = 1, max = 168, label = 'Hours that "Approve once" lasts', help = 'After this the player is checked like everyone else.' },
    { name = 'retentionDays', kind = 'number', standard = 30, min = 1, max = 365, label = 'Days to keep records of players without a ban', help = 'Counted from their last visit.' },
    { name = 'proofAccounts', kind = 'number', standard = 5, min = 3, max = 50, label = 'Accounts needed to trust IP addresses', help = 'Network rules and the VPN check start after this many different accounts.' },
    { name = 'proofAddresses', kind = 'number', standard = 4, min = 3, max = 50, label = 'Addresses needed to trust IP addresses', help = 'They must come from at least this many different addresses.' },
    { name = 'brakePlayers', kind = 'number', standard = 5, min = 2, max = 50, label = 'Safety brake: refused regulars', help = 'This many regular players refused in a short time switch test mode on.' },
    { name = 'brakeMinutes', kind = 'number', standard = 10, min = 1, max = 120, label = 'Safety brake: minutes', help = 'The time in which they are counted.' },
    { name = 'regularJoins', kind = 'number', standard = 3, min = 2, max = 50, label = 'Visits that make someone a regular', help = 'Only regulars count for the safety brake.' },
    { name = 'regularDays', kind = 'number', standard = 3, min = 1, max = 60, label = 'Days since the first visit of a regular', help = 'Only regulars count for the safety brake.' },
}

local byName = {}
for _, s in ipairs(Settings.list) do
    byName[s.name] = s
    Settings.values[s.name] = s.standard
end

local states = {}

local function decode(s, text)
    if s.kind == 'switch' then
        if text == 'true' then return true end
        if text == 'false' then return false end
        return nil
    end
    if s.kind == 'number' then return tonumber(text) end
    return text
end

function Settings.valid(name, value)
    local s = byName[name]
    if not s then return false end
    if s.kind == 'switch' then return type(value) == 'boolean' end
    if s.kind == 'number' then return type(value) == 'number' and value == math.floor(value) and value >= s.min and value <= s.max end
    for _, choice in ipairs(s.choices) do
        if choice == value then return true end
    end
    return false
end

function Settings.describe(name)
    return byName[name]
end

function Settings.load()
    for _, row in ipairs(Database.query('SELECT name, value FROM dev_admin_settings')) do
        if row.name:sub(1, 1) == '_' then
            states[row.name:sub(2)] = row.value
        elseif byName[row.name] then
            local value = decode(byName[row.name], row.value)
            if type(value) == 'number' then value = math.floor(value) end
            if Settings.valid(row.name, value) then Settings.values[row.name] = value end
        end
    end
    Settings.loaded = true
    if Settings.values.testMode and not states.testSince then Settings.remember('testSince', tostring(nowMs())) end
end

local function save(name, text, by)
    Database.query([[INSERT INTO dev_admin_settings (name, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)]], { name, text, nowMs(), by })
end

function Settings.set(name, value, by)
    save(name, tostring(value), by)
    Settings.apply(name, value)
end

function Settings.apply(name, value)
    local before = Settings.values[name]
    Settings.values[name] = value
    if name == 'testMode' and value and not before then
        Settings.remember('testSince', tostring(nowMs()))
        Settings.remember('testReminded', '')
    end
end

function Settings.state(name)
    return states[name]
end

function Settings.remember(name, text)
    if states[name] == text then return end
    states[name] = text
    CreateThread(function()
        local ok, problem = pcall(save, '_' .. name, text, 'dev_admin')
        if not ok then Log.warn(('A setting was not saved: %s'):format(problem)) end
    end)
end

SelfCheck = {}

local COLORS = { PASS = '^2', WARN = '^3', FAIL = '^1' }
local RANKS = { helper = 'Helper', moderator = 'Moderator', admin = 'Admin', senior_admin = 'Senior Admin', owner = 'Owner', nobody = 'nobody' }

local configProblems = {}
do
    local function fix(key, standard, valid)
        if type(Config) == 'table' and valid(Config[key]) then return end
        if type(Config) ~= 'table' then Config = {} end
        Config[key] = standard
        configProblems[#configProblems + 1] = key
    end
    fix('command', 'admin', function(v) return type(v) == 'string' and v:match('^[%w_]+$') ~= nil and #v <= 32 end)
    fix('key', 'F6', function(v) return type(v) == 'string' and v:match('^[%w_]+$') ~= nil and #v <= 32 end)
    fix('idleMinutes', 15, function(v) return type(v) == 'number' and v >= 5 and v <= 60 end)
    fix('serverName', '', function(v) return type(v) == 'string' and #v <= 60 end)
    fix('appeal', '', function(v) return type(v) == 'string' and #v <= 120 end)
end

local function checkResource(add, name, level, why)
    if isStarted(name) then
        add('PASS', name, ('Running, %s.'):format(GetResourceMetadata(name, 'version', 0) or 'unknown version'))
    else
        add(level, name, ('%s is %s.'):format(name, GetResourceState(name)), why)
    end
end

local function checkConnection(add)
    if not isStarted('dev_discord') then
        add('FAIL', 'dev_discord', ('dev_discord is %s, so nobody has staff access.'):format(GetResourceState('dev_discord')),
            'Put "ensure dev_discord" directly above "ensure dev_admin" in server.cfg and read its own report.')
        return
    end
    local ok, status = Access.ask('getStatus')
    if not ok or type(status) ~= 'table' then
        add('FAIL', 'dev_discord', ('Version %s is too old for dev_admin.'):format(GetResourceMetadata('dev_discord', 'version', 0) or 'unknown'),
            'Upload dev_discord 1.2.0 or newer, then restart the server.')
        return
    end
    if status.ready then add('PASS', 'dev_discord', ('Running, %s.'):format(status.version))
    else add('FAIL', 'dev_discord', 'It is running but not ready, usually because it cannot reach the database.', 'Type dev_discord_report and fix what it says first.') end

    if status.discord == 'online' then add('PASS', 'Discord', 'Connected. Role changes arrive at once.')
    elseif status.discord == 'connecting' then add('WARN', 'Discord', 'Not connected right now. Staff keep their last confirmed role for a few minutes.', 'It reconnects by itself. If this stays, type dev_discord_report.')
    else add('FAIL', 'Discord', 'The bot has no working token or server ID yet, so no role can be read.', 'Type dev_discord_report and fix what it says first.') end

    local r = Access.registration
    if type(r) ~= 'table' then
        add('FAIL', 'Permissions', 'They could not be registered with dev_discord.', 'Restart dev_admin. If it stays, send this report.')
    elseif (r.accepted or 0) ~= #Permissions then
        add('FAIL', 'Permissions', ('dev_discord accepted %d of %d.'):format(r.accepted or 0, #Permissions), 'The folder must be called dev_admin. Upload it again if you edited server/permissions.lua.')
    else
        add('PASS', 'Permissions', ('All %d registered with dev_discord.'):format(#Permissions))
    end

    local different, same = {}, 0
    if type(r) == 'table' then
        local yours = {}
        for _, name in ipairs(r.yours or {}) do yours[name] = true end
        for _, p in ipairs(Permissions) do
            local name = 'dev_admin.' .. p.name
            local now = r.ranks and r.ranks[name]
            if yours[name] and now ~= p.rank then
                different[#different + 1] = ('%s from %s, standard %s'):format(name, RANKS[now] or 'nobody', RANKS[p.rank])
            elseif yours[name] then
                same = same + 1
            end
        end
        if #different > 0 then
            add('WARN', 'Your own permission lines', ('Your permissions.cfg changes %d: %s.'):format(#different, table.concat(different, '; ')),
                'Nothing, if you chose this. If not, delete the lines with these names from dev_discord/config/permissions.cfg.')
        else
            add('PASS', 'Your own permission lines', same > 0 and ('%d lines of your own, all like the standard.'):format(same) or 'None. The standard ranks are used.')
        end
    end

    if not status.automaticDuty then
        add('WARN', 'Automatic duty', 'Switched off, so staff must clock on by hand.', 'Set automatic: true under duty in dev_discord/config/config.js.')
    elseif not isStarted('ox_core') then
        add('WARN', 'Automatic duty', 'Without ox_core, staff are clocked on before they choose a character.', 'Make sure ox.cfg starts ox_core.')
    else
        add('PASS', 'Automatic duty', 'Staff are clocked on when their character is loaded.')
    end

    local n = Duty.count()
    add('PASS', 'Staff', ('%d connected, %d on duty, %d idle, %d clocked off by hand.'):format(n.staff, n.on, n.idle, n.paused))
end

local function checkConflicts(add)
    local others = {}
    for i = 0, GetNumResources() - 1 do
        local name = GetResourceByFindIndex(i)
        if name and name ~= RESOURCE and name:lower():find('admin', 1, true) and isStarted(name) then others[#others + 1] = name end
    end
    if #others > 0 then
        add('WARN', 'Conflicts', ('Also running: %s.'):format(table.concat(others, ', ')), 'Two admin menus can undo each other\'s work. Remove the "ensure" line of the one you do not use.')
    else
        add('PASS', 'Conflicts', 'No other admin resource is running. txAdmin\'s own menu is fine.')
    end
end

local function checkProtection(add)
    local s = Settings.values
    if not Bans.loaded then
        add('FAIL', 'Ban list', 'Not loaded yet, so dev_admin cannot refuse banned players.', 'Fix the database line below first. It loads by itself after that.')
        return
    end
    add('PASS', 'Ban list', ('%d active, loaded into memory.'):format(Bans.count()))

    local mode = Protection.mode()
    if mode == 'off' then
        add('WARN', 'Ban protection', 'Switched off in server.cfg. dev_admin refuses nobody.', 'Remove the line "set dev_admin_protection" from server.cfg when you are done.')
    elseif mode == 'accounts' then
        add('WARN', 'Ban protection', 'Limited to accounts in server.cfg.', 'Remove the line "set dev_admin_protection" from server.cfg when you are done.')
    elseif s.testMode then
        local since = tonumber(Settings.state('testSince') or '')
        add('PASS', 'Ban protection', ('Test mode%s. Bans on accounts work, all other rules only watch.'):format(since and (' since %s'):format(dateText(since)) or ''))
    else
        add('PASS', 'Ban protection', 'On. All rules can refuse players.')
    end

    if not Identity.canHash() then
        add('WARN', 'Hash secret', ('%s Hardware, network and VPN checks are off.'):format(Identity.secretProblem()), 'Add the two lines for dev_admin_hash_secret to server.cfg, above "ensure dev_admin". GUIDE.md shows them.')
    elseif Protection.secretChanged then
        add('WARN', 'Hash secret', 'It is not the same as before, so old hardware and network records do not match any more.', 'Do you still have the old one? Put it back into server.cfg. If not, ignore this. New records are being collected.')
    else
        add('PASS', 'Hash secret', 'Set.')
    end

    if Identity.canHash() then
        if Network.state == 'proven' then
            add('PASS', 'IP addresses', 'The server sees real player addresses.')
        elseif Network.state == 'unsafe' then
            add('WARN', 'IP addresses', ('%s Network rules and the VPN check are off.'):format(Network.explain()), 'Ask your host whether the server gets the real IP addresses of players. It switches back on by itself when they look right.')
        else
            add('PASS', 'IP addresses', ('Still learning: %d of %d accounts, %d of %d addresses. Network rules and the VPN check wait for this.'):format(
                math.min(Network.accounts, s.proofAccounts), s.proofAccounts, math.min(Network.addresses, s.proofAddresses), s.proofAddresses))
        end
        if s.vpn == 'off' and s.hosting == 'off' then
            add('PASS', 'VPN check', 'Switched off in the settings.')
        elseif not Vpn.hasKey() then
            add('WARN', 'VPN check', 'No key, so nobody is checked for a VPN.', 'Add the two lines for dev_admin_vpn_key to server.cfg, above "ensure dev_admin". GUIDE.md shows them.')
        elseif Vpn.problem then
            add('WARN', 'VPN check', ('The service has a problem: %s'):format(Vpn.problem), 'Players get in and are flagged until it works. If this stays, check your key and the daily limit on proxycheck.io.')
        else
            add('PASS', 'VPN check', ('Ready. %d lookups since the start.'):format(Vpn.lookups))
        end
    end
    if Config.appeal == '' then
        add('WARN', 'Appeal link', 'Refused players do not see where they can appeal.', 'Write your Discord invite after appeal in config/config.lua, then restart dev_admin.')
    end
end

local function checkOtherBans(add)
    local found = {}
    local ok, rows = pcall(Database.query, "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'banned_users'")
    if ok and rows[1] and rows[1].n > 0 then
        local read, bans = pcall(Database.query, 'SELECT COUNT(*) AS n FROM banned_users WHERE unban_at IS NULL OR unban_at > NOW()')
        if read and bans[1] and bans[1].n > 0 then found[#found + 1] = ('ox_core has %d'):format(bans[1].n) end
    end
    if isStarted('ox_lib') then
        local read, row = pcall(function() return exports.ox_lib:dbFindOne('SELECT COUNT(*) AS n FROM user_bans WHERE expires_at IS NULL OR expires_at > unixepoch()', {}) end)
        if read and type(row) == 'table' and (row.n or 0) > 0 then found[#found + 1] = ('ox_lib has %d'):format(row.n) end
    end
    if #found > 0 then
        add('WARN', 'Other ban lists', ('%s active bans of its own. Those players are refused without dev_admin knowing.'):format(table.concat(found, ', ')), 'Find out which script made them. Your staff cannot see or lift these in dev_admin.')
    else
        add('PASS', 'Other ban lists', 'ox_core and ox_lib have no bans of their own.')
    end
end

local function checkPanel(add)
    if not LoadResourceFile(RESOURCE, 'ui/index.html') then
        add('FAIL', 'Panel', 'The folder ui is missing, so the panel stays empty.', 'Upload the whole dev_admin folder again, with ui inside.')
    elseif not Database.ready then
        add('WARN', 'Panel', 'Every action waits for the database, because it could not be written down.', 'Fix the database line above first.')
    elseif not People.ready then
        add('WARN', 'Panel', 'The list of known players is not loaded yet.', 'It tries again every minute. If this stays, send this report.')
    else
        add('PASS', 'Panel', ('Ready. %d players in the list.'):format(People.total()))
    end
    if not LoadResourceFile(RESOURCE, 'exports/README.txt') then
        add('WARN', 'Log export', 'The folder exports is missing, so logs cannot be saved as a file.', 'Create the folder exports inside dev_admin, or upload dev_admin again.')
    end
    add('PASS', 'Time and weather', World.problem() and 'vMenu controls them, so these two controls are locked in the panel.' or 'The panel can set them.')
    add('PASS', 'Revive', Moves.reviveProblem() and 'ox_core brings players back by itself, so the button is locked in the panel.' or 'The panel can revive players.')
end

function SelfCheck.lines()
    local results = {}
    local function add(level, name, detail, fix) results[#results + 1] = { level = level, name = name, detail = detail, fix = fix } end

    if RESOURCE == 'dev_admin' then add('PASS', 'Resource name', RESOURCE)
    else add('FAIL', 'Resource name', ('The folder is called "%s".'):format(RESOURCE), 'Rename it to dev_admin. The permission names use that name.') end

    if #configProblems == 0 then add('PASS', 'Configuration', 'config.lua is valid.')
    else add('WARN', 'Configuration', ('Not usable, so the standard is used: %s.'):format(table.concat(configProblems, ', ')), 'Correct these in config/config.lua, then restart dev_admin.') end

    checkResource(add, 'oxmysql', 'FAIL', 'Make sure ox.cfg starts oxmysql, and that "ensure dev_admin" comes after "exec ox.cfg".')
    checkResource(add, 'ox_lib', 'FAIL', 'Short messages and the report form need ox_lib. Make sure ox.cfg starts it.')
    checkResource(add, 'ox_core', 'FAIL', 'Make sure ox.cfg starts ox_core.')
    checkResource(add, 'ox_inventory', 'WARN', 'The inventory page needs it. Make sure ox.cfg starts it.')
    checkConnection(add)

    if Database.ready then
        local ok, problem = pcall(Database.query, 'SELECT 1 AS ok')
        if ok then add('PASS', 'Database', 'Connected and up to date.')
        else add('FAIL', 'Database', tostring(problem), 'Check that your database is running and that oxmysql shows no errors.') end
    else
        add('FAIL', 'Database', Database.problem or 'Not connected.', 'Check that oxmysql shows no errors. dev_admin tries again every minute.')
    end
    checkPanel(add)
    checkProtection(add)
    if Database.ready then checkOtherBans(add) end
    checkConflicts(add)
    if #Log.recent > 0 then add('WARN', 'Problems since the start', table.concat(Log.recent, ' | '), 'Send this report if you do not know why.') end

    local count = { PASS = 0, WARN = 0, FAIL = 0 }
    local out = { '================= dev_admin report =================' }
    for _, r in ipairs(results) do
        count[r.level] = count[r.level] + 1
        out[#out + 1] = ('%s%s^7  %s: %s'):format(COLORS[r.level], r.level, r.name, r.detail)
        if r.fix then out[#out + 1] = '      Fix: ' .. r.fix end
    end
    out[#out + 1] = ('%d passed, %d warnings, %d failed'):format(count.PASS, count.WARN, count.FAIL)
    out[#out + 1] = '===================================================='
    return out
end

function SelfCheck.print()
    for _, line in ipairs(SelfCheck.lines()) do print(line) end
end

local function hasOxLib()
    return GetResourceState('ox_lib') == 'started'
end

local function notify(data)
    if type(data) ~= 'table' or type(data.message) ~= 'string' then return end
    local title = type(data.title) == 'string' and data.title or 'Server'

    if hasOxLib() then
        exports.ox_lib:notify({
            title = title,
            description = data.message,
            type = (data.type == nil or data.type == 'inform') and 'info' or data.type,
            duration = data.announcement and 12000 or 7000,
            position = data.announcement and 'top' or 'top-right',
        })
        return
    end

    TriggerEvent('chat:addMessage', { args = { title, data.message } })
end

RegisterNetEvent('dev_discord:notify', notify)

CreateThread(function()
    while not NetworkIsSessionStarted() do Wait(500) end
    Wait(5000)
    TriggerServerEvent('dev_discord:ready')
end)

local categories
local waitingForCategories = false

local function textDialog(title, label, minimum)
    local result = exports.ox_lib:inputDialog(title, {
        { type = 'textarea', label = label, required = true, autosize = true, minLength = minimum, maxLength = 400 },
    })
    return result and result[1]
end

local function openReportForm()
    local options = {}
    for i = 1, #categories do options[i] = { value = categories[i], label = categories[i] } end

    local result = exports.ox_lib:inputDialog('Report to staff', {
        { type = 'select', label = 'Category', options = options, required = true },
        { type = 'textarea', label = 'What happened?', required = true, autosize = true, minLength = 10, maxLength = 1000 },
        { type = 'input', label = 'Players involved', description = 'Names or server IDs, if you know them', maxLength = 200 },
    })
    if not result then return end

    TriggerServerEvent('dev_discord:report:create', {
        category = result[1],
        description = result[2],
        involved = result[3] or '',
    })
end

local statusNames = { open = 'Waiting for staff', claimed = 'In progress', resolved = 'Resolved' }

local function conversation(report)
    local rows = {
        { title = 'Description', description = report.description, icon = 'file-lines', readOnly = true },
    }
    if report.involved ~= '' then
        rows[#rows + 1] = { title = 'Players involved', description = report.involved, icon = 'users', readOnly = true }
    end
    for _, message in ipairs(report.messages) do
        rows[#rows + 1] = {
            title = ('%s (%s)'):format(message.author, message.staff and 'staff' or 'player'),
            description = message.body,
            icon = message.staff and 'shield-halved' or 'user',
            readOnly = true,
        }
    end
    if report.resolution ~= '' then
        rows[#rows + 1] = { title = 'Resolution', description = report.resolution, icon = 'circle-check', readOnly = true }
    end
    return rows
end

local function openMine(report)
    local rows = conversation(report)
    if report.status ~= 'resolved' then
        rows[#rows + 1] = {
            title = 'Reply',
            icon = 'reply',
            onSelect = function()
                local text = textDialog(('Report %d'):format(report.id), 'Message to staff', 2)
                if text then TriggerServerEvent('dev_discord:report:say', { id = report.id, text = text }) end
            end,
        }
    end
    exports.ox_lib:registerContext({ id = 'dev_discord_mine_one', title = ('Report %d'):format(report.id), menu = 'dev_discord_mine', options = rows })
    exports.ox_lib:showContext('dev_discord_mine_one')
end

local function handle(id, action, text)
    TriggerServerEvent('dev_discord:report:handle', { id = id, action = action, text = text })
end

local function openHandled(report)
    local rows = conversation(report)
    if report.status == 'open' then
        rows[#rows + 1] = { title = 'Claim', icon = 'hand', onSelect = function() handle(report.id, 'claim') end }
    end
    rows[#rows + 1] = {
        title = 'Reply to player',
        icon = 'reply',
        onSelect = function()
            local text = textDialog(('Report %d'):format(report.id), 'Message to player', 2)
            if text then handle(report.id, 'reply', text) end
        end,
    }
    rows[#rows + 1] = {
        title = 'Resolve',
        icon = 'circle-check',
        onSelect = function()
            local text = textDialog(('Resolve report %d'):format(report.id), 'What was done?', 2)
            if text then handle(report.id, 'resolve', text) end
        end,
    }
    exports.ox_lib:registerContext({ id = 'dev_discord_queue_one', title = ('Report %d'):format(report.id), menu = 'dev_discord_queue', options = rows })
    exports.ox_lib:showContext('dev_discord_queue_one')
end

local function openList(id, title, reports, empty, onSelect)
    if #reports == 0 then
        notify({ title = title, message = empty })
        return
    end
    local rows = {}
    for i, report in ipairs(reports) do
        rows[i] = {
            title = ('%d. %s'):format(report.id, report.category),
            description = ('%s | %s'):format(report.reporter, statusNames[report.status] or report.status)
                .. (report.claimedBy ~= '' and (' | ' .. report.claimedBy) or ''),
            arrow = true,
            onSelect = function() onSelect(report) end,
        }
    end
    exports.ox_lib:registerContext({ id = id, title = title, options = rows })
    exports.ox_lib:showContext(id)
end

RegisterNetEvent('dev_discord:report:data', function(kind, payload)
    if kind == 'categories' then
        categories = payload
        if waitingForCategories then
            waitingForCategories = false
            openReportForm()
        end
    elseif kind == 'created' then
        notify({ title = 'Report sent', message = ('Your report number is %d. Follow it with /myreports.'):format(payload.id), type = 'success' })
    elseif kind == 'mine' then
        openList('dev_discord_mine', 'My reports', payload, 'You have not sent any reports.', openMine)
    elseif kind == 'queue' then
        openList('dev_discord_queue', 'Open reports', payload, 'There are no open reports.', openHandled)
    end
end)

local function command(name, help, run)
    RegisterCommand(name, function()
        if not hasOxLib() then
            notify({ title = 'Reports', message = 'The report menu needs ox_lib, which is not running.' })
            return
        end
        run()
    end, false)
    TriggerEvent('chat:addSuggestion', '/' .. name, help)
end

command('report', 'Send a report to staff', function()
    if categories then
        openReportForm()
    else
        waitingForCategories = true
        TriggerServerEvent('dev_discord:report:categories')
    end
end)

command('myreports', 'See your reports and staff replies', function()
    TriggerServerEvent('dev_discord:report:mine')
end)

command('reports', 'Staff: handle open reports', function()
    if GetResourceState('dev_admin') == 'started' then
        local ok, opened = pcall(function() return exports.dev_admin:openReports() end)
        if ok and opened then return end
    end
    TriggerServerEvent('dev_discord:report:queue')
end)

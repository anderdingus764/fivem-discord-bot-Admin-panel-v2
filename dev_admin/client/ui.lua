UI = {}

local kinds = { inform = 'info', success = 'success', warning = 'warning', error = 'error' }

function UI.notify(data)
    if type(data) ~= 'table' or type(data.message) ~= 'string' then return end
    local title = type(data.title) == 'string' and data.title or 'Staff'
    if GetResourceState('ox_lib') == 'started' then
        exports.ox_lib:notify({
            id = data.id,
            title = title,
            description = data.message,
            type = kinds[data.type] or 'info',
            duration = data.duration or 7000,
            position = 'top-right',
        })
    else
        TriggerEvent('chat:addMessage', { args = { title, data.message } })
    end
end

function UI.keyName(command)
    local label = GetControlInstructionalButton(0, joaat(command) | 0x80000000, true)
    return type(label) == 'string' and label:match('^t_(.+)$') or nil
end

function UI.howToOpen()
    local key = UI.keyName('dev_admin_open')
    if key then return ('Press %s or type /%s to open the panel. All tools start switched off.'):format(key, Config.command) end
    return ('Type /%s to open the panel. The key is %s if you never changed it.'):format(Config.command, Config.key)
end

fx_version 'cerulean'
game 'gta5'

name 'dev_admin'
description 'Staff panel with Discord-role permissions and automatic duty'
version '0.3.0'

ui_page 'ui/index.html'

shared_script 'config/config.lua'

server_scripts {
    'server/core.lua',
    'server/crypto.lua',
    'server/address.lua',
    'server/identity.lua',
    'server/database.lua',
    'server/permissions.lua',
    'server/access.lua',
    'server/guard.lua',
    'server/settings.lua',
    'server/messages.lua',
    'server/alerts.lua',
    'server/seen.lua',
    'server/bans.lua',
    'server/exceptions.lua',
    'server/network.lua',
    'server/vpn.lua',
    'server/rules.lua',
    'server/attempts.lua',
    'server/protection.lua',
    'server/staff.lua',
    'server/duty.lua',
    'server/panel/kit.lua',
    'server/panel/live.lua',
    'server/panel/people.lua',
    'server/panel/history.lua',
    'server/panel/reports.lua',
    'server/panel/moves.lua',
    'server/panel/spectate.lua',
    'server/panel/cars.lua',
    'server/panel/inventory.lua',
    'server/panel/world.lua',
    'server/panel/resources.lua',
    'server/panel/players.lua',
    'server/panel/tools.lua',
    'server/panel/session.lua',
    'server/panel/router.lua',
    'server/selfcheck.lua',
    'server/main.lua',
}

client_scripts {
    'client/ui.lua',
    'client/activity.lua',
    'client/panel/screen.lua',
    'client/panel/link.lua',
    'client/panel/body.lua',
    'client/panel/tools.lua',
    'client/panel/spectate.lua',
    'client/panel/held.lua',
    'client/panel/orders.lua',
    'client/panel/world.lua',
    'client/main.lua',
}

files {
    'ui/index.html',
    'ui/assets/*',
}

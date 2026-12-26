fx_version 'cerulean'
game 'gta5'
lua54 'yes'
node_version '22'

name 'dev_discord'
author 'Dev server'
description 'Discord bot, automatic Discord setup and Discord-role permissions'
version '2.0.0'

server_scripts {
    'config/config.js',
    'config/community.js',
    'dist/server.js',
}

client_script 'client/main.lua'

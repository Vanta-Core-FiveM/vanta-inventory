fx_version 'cerulean'
game 'gta5'
lua54 'yes'
name 'vanta-inventory'
author 'Vanta Core'
description 'Slot-based inventory for Vanta Core: stashes, trunks, gloveboxes, shops and drops. Forked from qb-inventory.'
version '1.0.0'
repository 'https://github.com/Vanta-Core-FiveM/vanta-inventory'

-- Lets resources that use exports['qb-inventory'] or depend on qb-inventory run with this one instead.
provide 'qb-inventory'

shared_scripts {
    '@vanta-core/shared/locale.lua',
    'locales/en.lua',
    'locales/*.lua',
    'shared/vanta.lua',
    'config/*.lua',
}

client_scripts {
    'client/main.lua',
    'client/drops.lua',
    'client/vehicles.lua',
}

server_scripts {
    '@oxmysql/lib/MySQL.lua',
    'server/main.lua',
    'server/functions.lua',
    'server/commands.lua',
    'server/hooks.lua',
}

ui_page 'html/index.html'

files {
    'html/index.html',
    'html/main.css',
    'html/app.js',
    'html/vanta.css',
    'html/icons.js',
    'html/images/*.png',
    'html/images/*.PNG', -- some item pictures use an upper-case extension; Linux servers match case
}

dependencies {
    'vanta-core',
    'vanta-target',
}

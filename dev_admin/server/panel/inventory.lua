Inventory = {}

local MOST = 1000000
local items = { at = -math.huge, list = nil, byName = {} }

local function call(name, ...)
    if not isStarted('ox_inventory') then return false, 'ox_inventory is not running.' end
    local args = table.pack(...)
    return pcall(function() return exports.ox_inventory[name](nil, table.unpack(args, 1, args.n)) end)
end

local function picture(name, given)
    if type(given) == 'string' and given ~= '' then
        if given:match('^https?://') then return given end
        if given:match('^nui://') then return given end
        name = given:gsub('%.%w+$', '') .. (given:match('%.%w+$') or '.png')
    else
        name = name .. '.png'
    end
    return ('%s/%s'):format(GetConvar('inventory:imagepath', 'nui://ox_inventory/web/images'), name)
end

local function prepare()
    if items.list and GetGameTimer() - items.at < 300000 then return true end
    local ok, all = call('Items')
    if not ok or type(all) ~= 'table' then return items.list ~= nil end
    local list, byName = {}, {}
    for name, item in pairs(all) do
        if type(item) == 'table' then
            local entry = {
                name = name, label = cleanText(item.label or name, 60), weight = math.floor(tonumber(item.weight) or 0),
                image = picture(name, type(item.client) == 'table' and item.client.image or nil),
            }
            list[#list + 1], byName[name] = entry, entry
        end
    end
    items.at, items.list, items.byName = GetGameTimer(), Panel.sorted(list, 'label'), byName
    return true
end

local function details(metadata)
    if type(metadata) ~= 'table' then return nil end
    local parts = {}
    local function add(text) if #parts < 4 then parts[#parts + 1] = cleanText(text, 60) end end
    if metadata.serial then add(('Serial %s'):format(tostring(metadata.serial))) end
    if metadata.plate then add(('Plate %s'):format(tostring(metadata.plate))) end
    if metadata.ammo then add(('%s rounds'):format(tostring(metadata.ammo))) end
    if type(metadata.durability) == 'number' and metadata.durability <= 100 then add(('%d %% durability'):format(math.floor(metadata.durability))) end
    if type(metadata.description) == 'string' then add(metadata.description) end
    if type(metadata.type) == 'string' then add(metadata.type) end
    return #parts > 0 and table.concat(parts, ', ') or nil
end

function Inventory.read(src)
    prepare()
    local ok, inventory = call('GetInventory', src)
    if not ok or type(inventory) ~= 'table' then return { weight = 0, maxWeight = 0, slots = 0, items = {} } end
    local list = {}
    for _, slot in pairs(type(inventory.items) == 'table' and inventory.items or {}) do
        if type(slot) == 'table' and slot.name and (slot.count or 0) > 0 then
            local metadata = type(slot.metadata) == 'table' and slot.metadata or {}
            list[#list + 1] = {
                slot = slot.slot, item = slot.name, label = cleanText(metadata.label or slot.label or slot.name, 60), count = slot.count,
                weight = math.floor((slot.weight or 0) / slot.count + 0.5), image = picture(slot.name, metadata.imageurl or metadata.image or (items.byName[slot.name] and items.byName[slot.name].image)),
                info = details(metadata),
            }
        end
    end
    return { weight = math.floor(inventory.weight or 0), maxWeight = math.floor(inventory.maxWeight or 0), slots = inventory.slots or 0, items = Panel.sorted(list, 'slot') }
end

local function amount(src, name)
    local ok, count = call('GetItemCount', src, name)
    return ok and tonumber(count) or 0
end

local function target(args, src, access)
    local person = People.find(args.id)
    if not person then return nil, Panel.MISSING, 'gone' end
    if not person.src then return nil, ('%s has left the server. Nothing was changed.'):format(person.name), 'gone' end
    if person.src ~= src then
        local level, known = Access.level(person.src)
        if not known then return nil, 'The role of this player can\'t be checked right now. Try again in a moment.' end
        if level > access.level then return nil, 'You can\'t change the inventory of a higher rank.', 'denied' end
    end
    if not isStarted('ox_inventory') then return nil, 'ox_inventory is not running.' end
    if not person.charId then return nil, ('%s has not chosen a character yet.'):format(person.name) end
    return person
end

local WHY = {
    inventory_full = 'There is no free slot for it.',
    invalid_inventory = 'The inventory is not loaded yet.',
    not_enough_items = 'They no longer have that many.',
    not_enough_items_in_slot = 'They no longer have that many.',
    no_item_in_slot = 'That item is no longer there.',
}

Panel.topics.items = {
    permission = { 'inventory.view', 'inventory.modify' },
    every = 0,
    run = function()
        if not prepare() then return nil, 'ox_inventory did not answer, so there is no item list.', 'offline' end
        return items.list
    end,
}

Panel.calls['inventory.give'] = {
    permission = 'inventory.modify',
    fields = { id = 'person', item = 'word', count = 'number', reason = 'text' },
    run = function(src, args, access)
        local reason = Panel.words(args.reason, 3, 200)
        if not reason then return nil, 'Write a reason of at least 3 letters.' end
        if args.count < 1 or args.count > MOST then return nil, ('The amount must be between 1 and %d.'):format(MOST) end
        local person, problem, why = target(args, src, access)
        if not person then return nil, problem, why end
        prepare()
        local item = items.byName[args.item]
        if not item then return nil, 'This item does not exist in ox_inventory.' end
        local asked, fits = call('CanCarryItem', person.src, item.name, args.count)
        if not asked then return nil, 'ox_inventory did not answer. Nothing was changed.' end
        if not fits then return nil, ('%s can\'t carry %d %s. Give less, or ask them to make room.'):format(person.name, args.count, item.label) end
        local before = amount(person.src, item.name)
        local ok, added, detail = call('AddItem', person.src, item.name, args.count)
        if not ok or not added then return nil, ('Nothing was given. %s'):format(WHY[type(detail) == 'string' and detail or ''] or 'ox_inventory refused it.') end
        Panel.record(src, access, {
            kind = 'items', did = ('gave %d %s to'):format(args.count, item.label), person = person, title = 'Gave an item', reason = reason,
            before = ('%d %s'):format(before, item.label), after = ('%d %s'):format(amount(person.src, item.name), item.label),
        })
        return ('%s got %d %s.'):format(person.name, args.count, item.label)
    end,
}

Panel.calls['inventory.take'] = {
    permission = 'inventory.modify',
    fields = { id = 'person', slot = 'id', item = 'word', count = 'number', reason = 'text' },
    run = function(src, args, access)
        local reason = Panel.words(args.reason, 3, 200)
        if not reason then return nil, 'Write a reason of at least 3 letters.' end
        if args.count < 1 or args.count > 2 ^ 31 then return nil, 'Enter an amount.' end
        local person, problem, why = target(args, src, access)
        if not person then return nil, problem, why end
        local asked, slot = call('GetSlot', person.src, args.slot)
        if not asked then return nil, 'ox_inventory did not answer. Nothing was changed.' end
        if type(slot) ~= 'table' or slot.name ~= args.item then return nil, 'That item is no longer in this slot.' end
        if slot.count < args.count then return nil, ('%s no longer has that many.'):format(person.name) end
        local label = cleanText(slot.label or slot.name, 60)
        local before = amount(person.src, args.item)
        local ok, removed, detail = call('RemoveItem', person.src, args.item, args.count, nil, args.slot)
        if not ok or not removed then return nil, ('Nothing was taken. %s'):format(WHY[type(detail) == 'string' and detail or ''] or 'ox_inventory refused it.') end
        Panel.record(src, access, {
            kind = 'items', did = ('took %d %s from'):format(args.count, label), person = person, title = 'Took an item', reason = reason,
            before = ('%d %s'):format(before, label), after = ('%d %s'):format(amount(person.src, args.item), label),
        })
        return ('Took %d %s from %s.'):format(args.count, label, person.name)
    end,
}

Panel.calls['inventory.clear'] = {
    permission = 'inventory.clear',
    fields = { id = 'person', reason = 'text' },
    run = function(src, args, access)
        local reason = Panel.words(args.reason, 3, 200)
        if not reason then return nil, 'Write a reason of at least 3 letters.' end
        local person, problem, why = target(args, src, access)
        if not person then return nil, problem, why end
        local had = Inventory.read(person.src).items
        if #had == 0 then return nil, 'It is already empty.' end
        local parts = {}
        for i, slot in ipairs(had) do parts[i] = ('%d %s'):format(slot.count, slot.item) end
        if not call('ClearInventory', person.src) then return nil, 'ox_inventory did not answer. Check the inventory before you try again.' end
        local left = Inventory.read(person.src).items
        if #left > 0 then return nil, 'Some items are still there. Another script may protect them.' end
        Panel.record(src, access, { kind = 'items', did = 'cleared the inventory of', person = person, title = 'Cleared an inventory', reason = reason, before = table.concat(parts, ', '), after = 'Empty', level = 'warn' })
        return ('The inventory of %s is empty.'):format(person.name)
    end,
}

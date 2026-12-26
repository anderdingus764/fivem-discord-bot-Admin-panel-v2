Cars = {}

local NEAR = 60
local CLASSES = {
    [0] = 'Compact', 'Sedan', 'SUV', 'Coupe', 'Muscle', 'Sports classic', 'Sports', 'Super', 'Motorcycle', 'Off-road', 'Industrial', 'Utility', 'Van',
    'Bicycle', 'Boat', 'Helicopter', 'Plane', 'Service', 'Emergency', 'Military', 'Commercial', 'Train', 'Open wheel',
}
local models = { byName = {}, byHash = {}, list = nil }
local owners = {}

local function ox(name, ...)
    if not isStarted('ox_core') then return nil end
    local args = table.pack(...)
    local ok, value = pcall(function() return exports.ox_core[name](nil, table.unpack(args, 1, args.n)) end)
    if not ok then return nil, value end
    return value
end

local function prepare()
    if models.list then return true end
    local all = ox('GetVehicleData')
    if type(all) ~= 'table' then return false end
    local list = {}
    for name, data in pairs(all) do
        if type(data) == 'table' and data.category ~= 'trailer' and data.type ~= 'trailer' and data.type ~= 'train' then
            local label = cleanText(data.name or name, 50)
            if type(data.make) == 'string' and data.make ~= '' then label = cleanText(('%s %s'):format(data.make, label), 60) end
            local entry = { name = name, label = label, kind = CLASSES[data.class] or 'Other' }
            list[#list + 1], models.byName[name] = entry, entry
        end
        models.byHash[joaat(name) & 0xffffffff] = cleanText(type(data) == 'table' and data.name or name, 50)
    end
    models.list = Panel.sorted(list, 'label')
    return true
end

function Cars.problem()
    if not isStarted('ox_core') then return 'ox_core is not running, so vehicles can\'t be managed.' end
    return nil
end

function Cars.label(entity)
    prepare()
    return models.byHash[GetEntityModel(entity) & 0xffffffff] or 'Unknown model'
end

local function plateOf(entity)
    return cleanText(GetVehicleNumberPlateText(entity) or '', 12)
end

function Cars.described(entity)
    return ('%s, %s'):format(Cars.label(entity), plateOf(entity))
end

local function ownerName(charId)
    if not charId then return nil end
    if owners[charId] == nil then
        local row = Database.query('SELECT fullName FROM characters WHERE charId = ?', { charId })[1]
        owners[charId] = row and cleanText(row.fullName, 64) or false
    end
    return owners[charId] or nil
end

function Cars.drivers()
    local byPed = {}
    for src, person in pairs(People.online) do
        local ped = GetPlayerPed(tostring(src))
        if ped and ped ~= 0 then byPed[ped] = person end
    end
    return byPed
end

function Cars.free(entity)
    if Cars.problem() then return false end
    for seat = -1, 14 do
        local ped = GetPedInVehicleSeat(entity, seat)
        if ped and ped ~= 0 then return false end
    end
    local vehicle, problem = ox('GetVehicleFromNetId', NetworkGetNetworkIdFromEntity(entity))
    return not problem and not (type(vehicle) == 'table' and vehicle.id ~= nil)
end

local function percent(value)
    return math.max(0, math.min(100, math.floor((value or 0) / 10 + 0.5)))
end

Panel.topics.cars = {
    permission = 'vehicles.use',
    every = 3,
    run = function(src)
        local here = Panel.point(src)
        if not here then return nil, 'Your character is not ready yet.', 'failed' end
        prepare()
        local list, byPed = {}, Cars.drivers()
        for _, entity in ipairs(GetAllVehicles()) do
            if DoesEntityExist(entity) and GetEntityRoutingBucket(entity) == here.bucket then
                local at = GetEntityCoords(entity)
                local distance = Panel.apart(at, here)
                if distance <= NEAR then list[#list + 1] = { entity = entity, distance = distance } end
            end
        end
        table.sort(list, function(a, b) return a.distance < b.distance end)
        local rows = {}
        for i = 1, math.min(#list, 40) do
            local entity = list[i].entity
            local net = NetworkGetNetworkIdFromEntity(entity)
            local vehicle = ox('GetVehicleFromNetId', net)
            local ped = GetPedInVehicleSeat(entity, -1)
            local driver = ped and ped ~= 0 and byPed[ped] or nil
            rows[i] = {
                net = net, model = Cars.label(entity), plate = plateOf(entity), distance = math.floor(list[i].distance + 0.5),
                driver = driver and driver.name or nil, owner = type(vehicle) == 'table' and ownerName(vehicle.owner) or nil,
                body = percent(GetVehicleBodyHealth(entity)), engine = percent(GetVehicleEngineHealth(entity)),
            }
        end
        return rows
    end,
}

Panel.topics.models = {
    permission = 'vehicles.use',
    every = 0,
    run = function()
        if not prepare() then return nil, 'ox_core did not answer, so there is no vehicle list.', 'offline' end
        return models.list
    end,
}

local function world()
    local byPlate = {}
    for _, entity in ipairs(GetAllVehicles()) do
        if DoesEntityExist(entity) then byPlate[plateOf(entity)] = entity end
    end
    return byPlate
end

local function modelName(name)
    prepare()
    return models.byHash[joaat(name or '') & 0xffffffff] or cleanText(name, 50)
end

local function whereIs(row, byPlate)
    if type(row.stored) == 'string' and row.stored ~= '' then return row.stored == 'impound' and 'the impound' or cleanText(row.stored, 40) end
    local entity = byPlate[cleanText(row.plate, 12)]
    if not entity then return nil end
    local at = GetEntityCoords(entity)
    return nil, { x = at.x, y = at.y, z = at.z }
end

function Cars.of(person)
    if not person.charId and person.stateId == '' then return {} end
    local rows
    if person.charId then
        rows = Database.query('SELECT plate, model, stored FROM vehicles WHERE owner = ? ORDER BY id LIMIT 60', { person.charId })
    else
        rows = Database.query('SELECT v.plate, v.model, v.stored FROM vehicles v JOIN characters c ON c.charId = v.owner WHERE c.stateId = ? ORDER BY v.id LIMIT 60', { person.stateId })
    end
    local list, byPlate = {}, #rows > 0 and world() or {}
    for i, row in ipairs(rows) do
        local stored, at = whereIs(row, byPlate)
        list[i] = { plate = cleanText(row.plate, 12), model = modelName(row.model), place = stored or '', at = at, out = at ~= nil }
    end
    return list
end

Panel.topics.owner = {
    permission = 'vehicles.use',
    every = 15,
    args = function(v) return type(v) == 'string' and #v <= 200 end,
    run = function(_, text)
        local wanted = cleanText(text, 40):lower()
        if wanted == '' then return {} end
        local rows = Database.query([[SELECT v.plate, v.model, v.stored, c.charId, c.fullName, c.stateId FROM vehicles v JOIN characters c ON c.charId = v.owner
          WHERE INSTR(LOWER(CONCAT(v.plate, ' ', c.fullName, ' ', c.stateId)), ?) > 0 ORDER BY v.id DESC LIMIT 40]], { wanted })
        local here = {}
        for src, person in pairs(People.online) do
            if person.charId then here[person.charId] = src end
        end
        local list = {}
        for i, row in ipairs(rows) do
            local stored = type(row.stored) == 'string' and row.stored ~= '' and (row.stored == 'impound' and 'the impound' or cleanText(row.stored, 40)) or nil
            list[i] = { plate = cleanText(row.plate, 12), model = modelName(row.model), owner = cleanText(row.fullName, 64), stateId = cleanText(row.stateId, 16), online = here[row.charId], stored = stored }
        end
        return list
    end,
}

function Cars.remove(entity)
    local vehicle = ox('GetVehicleFromNetId', NetworkGetNetworkIdFromEntity(entity))
    if type(vehicle) == 'table' and vehicle.vin then
        if vehicle.id then ox('CallVehicle', vehicle.vin, 'setStored', 'impound', true)
        else ox('CallVehicle', vehicle.vin, 'remove') end
    end
    if DoesEntityExist(entity) then DeleteEntity(entity) end
    return type(vehicle) == 'table' and vehicle.id ~= nil
end

Panel.calls['car.spawn'] = {
    permission = 'vehicles.use',
    fields = { model = 'word' },
    limit = 6,
    run = function(src, args, access)
        local problem = Cars.problem()
        if problem then return nil, problem end
        prepare()
        local model = models.byName[args.model]
        if not model then return nil, 'ox_core does not know this model.' end
        local here = Panel.point(src)
        if not here then return nil, 'Your character is not ready yet.' end
        local angle = math.rad(here.h)
        local spot = { x = here.x - math.sin(angle) * 5.0, y = here.y + math.cos(angle) * 5.0, z = here.z + 0.5 }
        local vehicle, why = ox('CreateVehicle', { model = model.name }, spot, (here.h + 90.0) % 360.0)
        if type(vehicle) ~= 'table' or not vehicle.entity or not DoesEntityExist(vehicle.entity) then
            if why then Log.warn(('A vehicle could not be created: %s'):format(why)) end
            return nil, 'ox_core could not create the vehicle. Move to a more open place and try again.'
        end
        if here.bucket ~= 0 then SetEntityRoutingBucket(vehicle.entity, here.bucket) end
        Panel.record(src, access, { kind = 'server', did = 'spawned', target = ('the %s %s'):format(model.label, cleanText(vehicle.plate, 12)), title = 'Spawned a vehicle' })
        return ('The %s is in front of you.'):format(model.label)
    end,
}

local GONE = 'That vehicle is no longer here.'

local function help(src, entity, what)
    local net = NetworkGetNetworkIdFromEntity(entity)
    local owner = validSource(NetworkGetEntityOwner(entity))
    local first = owner and People.online[owner] and owner or src
    if Moves.ask(first, what, { net = net }, 4000) then return true end
    return first ~= src and Moves.ask(src, what, { net = net }, 4000)
end

Panel.calls['car.do'] = {
    permission = 'vehicles.use',
    fields = { id = 'id', action = 'word' },
    limit = 20,
    run = function(src, args, access)
        local entity = args.id < 65536 and NetworkGetEntityFromNetworkId(args.id) or 0
        if not entity or entity == 0 or not DoesEntityExist(entity) or GetEntityType(entity) ~= 2 then return nil, GONE, 'gone' end
        local here = Panel.point(src)
        if not here then return nil, 'Your character is not ready yet.' end
        if GetEntityRoutingBucket(entity) ~= here.bucket or Panel.apart(GetEntityCoords(entity), here) > NEAR + 25 then return nil, 'That vehicle is too far away. Move closer and try again.' end
        local label, name = Cars.label(entity), ('the %s %s'):format(Cars.label(entity), plateOf(entity))
        if args.action == 'delete' then
            local owned = Cars.remove(entity)
            if not Panel.waitFor(2500, function() return not DoesEntityExist(entity) end) then return nil, ('The %s could not be removed. Another script may be holding it.'):format(label) end
            Panel.record(src, access, { kind = 'server', did = 'deleted', target = name, title = 'Deleted a vehicle', before = 'Out in the world', after = owned and 'In the impound' or 'Gone' })
            return ('The %s is gone.'):format(label)
        elseif args.action == 'repair' then
            if not help(src, entity, 'repair') then return nil, ('The %s could not be repaired. Move closer and try again.'):format(label) end
            if not Panel.waitFor(2500, function() return not DoesEntityExist(entity) or GetVehicleEngineHealth(entity) >= 950 end) or not DoesEntityExist(entity) then return nil, ('The %s is not repaired yet. Look at it before you try again.'):format(label) end
            Panel.record(src, access, { kind = 'server', did = 'repaired', target = name, title = 'Repaired a vehicle' })
            return ('The %s is repaired.'):format(label)
        elseif args.action == 'flip' then
            if not help(src, entity, 'flip') then return nil, ('The %s could not be turned over. Move closer and try again.'):format(label) end
            Panel.record(src, access, { kind = 'server', did = 'turned over', target = name, title = 'Turned a vehicle over' })
            return ('The %s is on its wheels.'):format(label)
        end
        Guard.forged(src, 'car.do', 'an unknown action')
        return nil, 'This request was not valid.'
    end,
}

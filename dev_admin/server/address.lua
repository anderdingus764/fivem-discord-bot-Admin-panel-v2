Address = {}

local function parse4(text)
    local a, b, c, d = text:match('^(%d%d?%d?)%.(%d%d?%d?)%.(%d%d?%d?)%.(%d%d?%d?)$')
    if not a then return nil end
    a, b, c, d = tonumber(a), tonumber(b), tonumber(c), tonumber(d)
    if a > 255 or b > 255 or c > 255 or d > 255 then return nil end
    return a, b, c, d
end

local function groups6(text)
    local list = {}
    if text == '' then return list end
    for part in (text .. ':'):gmatch('([^:]*):') do
        if part:find('.', 1, true) then
            local a, b, c, d = parse4(part)
            if not a then return nil end
            list[#list + 1] = a << 8 | b
            list[#list + 1] = c << 8 | d
        else
            if not part:match('^%x%x?%x?%x?$') then return nil end
            list[#list + 1] = tonumber(part, 16)
        end
    end
    return list
end

local function parse6(text)
    local head, tail = text:match('^(.-)::(.*)$')
    if not head then
        local all = groups6(text)
        return all and #all == 8 and all or nil
    end
    if tail:find('::', 1, true) then return nil end
    local first, last = groups6(head), groups6(tail)
    if not first or not last or #first + #last > 7 then return nil end
    for _ = 1, 8 - #first - #last do first[#first + 1] = 0 end
    for _, value in ipairs(last) do first[#first + 1] = value end
    return first
end

local function public4(a, b, c)
    if a == 0 or a == 10 or a == 127 or a >= 224 then return false end
    if a == 100 and b >= 64 and b <= 127 then return false end
    if a == 169 and b == 254 then return false end
    if a == 172 and b >= 16 and b <= 31 then return false end
    if a == 192 and (b == 168 or (b == 0 and c == 0)) then return false end
    if a == 198 and (b == 18 or b == 19) then return false end
    return true
end

local function make4(a, b, c, d)
    return {
        version = 4,
        text = ('%d.%d.%d.%d'):format(a, b, c, d),
        exact = ('4:%d.%d.%d.%d'):format(a, b, c, d),
        near = ('4:%d.%d.%d'):format(a, b, c),
        public = public4(a, b, c),
    }
end

function Address.parse(value)
    if type(value) ~= 'string' or #value > 64 then return nil end
    local text = value:lower():match('^%s*(.-)%s*$')
    text = text:match('^%[(.+)%]:?%d*$') or text:match('^([%d%.]+):%d+$') or text
    text = text:match('^([^%%]+)%%') or text
    local a, b, c, d = parse4(text)
    if a then return make4(a, b, c, d) end
    if not text:find(':', 1, true) then return nil end
    local g = parse6(text)
    if not g then return nil end
    if g[1] | g[2] | g[3] | g[4] | g[5] == 0 and g[6] == 0xffff then return make4(g[7] >> 8, g[7] & 255, g[8] >> 8, g[8] & 255) end
    return {
        version = 6,
        text = ('%x:%x:%x:%x:%x:%x:%x:%x'):format(table.unpack(g)),
        exact = ('6:%x:%x:%x:%x'):format(g[1], g[2], g[3], g[4]),
        near = ('6:%x:%x:%x'):format(g[1], g[2], g[3]),
        public = g[1] >= 0x2000 and g[1] <= 0x3fff,
    }
end

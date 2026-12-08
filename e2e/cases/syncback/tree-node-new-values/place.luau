local function at(p) local i=game for part in string.gmatch(p,"[^/]+") do local n=i:FindFirstChild(part) if not n then error("no "..part.." in "..p) end i=n end return i end
local function new(class,parent,name,src) local m=Instance.new(class) m.Name=name if src then m.Source=src end m.Parent=at(parent) return m end
local function mod(parent,name) return new("ModuleScript",parent,name,"return {}\n") end
local cfg = at("ReplicatedStorage/Config")
local s = Instance.new("StringValue") s.Name = "Motd" s.Value = "hello" s:SetAttribute("Lang", "en") s.Parent = cfg
local n = Instance.new("NumberValue") n.Name = "Limit" n.Value = 5 n.Parent = cfg
local f = Instance.new("Folder") f.Name = "Rates" f:SetAttribute("Owner", "me") f.Parent = cfg
local r = Instance.new("IntValue") r.Name = "Base" r.Value = 2 r.Parent = f
local m = Instance.new("Model") m.Name = "Rig" m.Parent = cfg
local p = Instance.new("Part") p.Name = "Torso" p.Parent = m

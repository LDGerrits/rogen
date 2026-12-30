local function at(p) local i=game for part in string.gmatch(p,"[^/]+") do local n=i:FindFirstChild(part) if not n then error("no "..part.." in "..p) end i=n end return i end
local function new(class,parent,name,src) local m=Instance.new(class) m.Name=name if src then m.Source=src end m.Parent=at(parent) return m end
local function moved(name, parent) local s = at("ServerScriptService/Combat/"..name) s.Source = string.gsub(s.Source, "= 5", "= 9") s.Parent = at("ServerScriptService/Combat/"..parent) end
moved("Hit", "Score")
moved("Miss", "Words")
moved("Block", "Flag")

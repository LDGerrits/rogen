local function at(p) local i=game for part in string.gmatch(p,"[^/]+") do local n=i:FindFirstChild(part) if not n then error("no "..part.." in "..p) end i=n end return i end
local function new(class,parent,name,src) local m=Instance.new(class) m.Name=name if src then m.Source=src end m.Parent=at(parent) return m end
for _, name in {"ServerStorage","ReplicatedStorage","ReplicatedFirst","StarterGui","StarterPack","StarterPlayer"} do game:GetService(name) end
new("StarterPlayerScripts","StarterPlayer","StarterPlayerScripts") new("StarterCharacterScripts","StarterPlayer","StarterCharacterScripts")
at("ServerScriptService/Combat/Hit").Parent = at("StarterPack")
new("Folder","ServerStorage","..") new("Folder","ServerStorage/..","..") new("Folder","ServerStorage/../..","..")
new("Folder","ServerStorage/../../..","src") new("Folder","ServerStorage/../../../src","Combat") new("Folder","ServerStorage/../../../src/Combat","Server")
new("ModuleScript","ServerStorage/../../../src/Combat/Server","Stay",'return "other"\n')

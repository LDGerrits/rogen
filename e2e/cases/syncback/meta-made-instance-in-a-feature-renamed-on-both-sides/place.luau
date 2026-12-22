local function at(p) local i=game for part in string.gmatch(p,"[^/]+") do local n=i:FindFirstChild(part) if not n then error("no "..part.." in "..p) end i=n end return i end
for _, side in { "ServerScriptService", "ReplicatedStorage/Shared" } do at(side .. "/Shop").Name = "Store" end

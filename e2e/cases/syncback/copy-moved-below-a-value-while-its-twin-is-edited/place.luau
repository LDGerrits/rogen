local function at(p) local i=game for part in string.gmatch(p,"[^/]+") do local n=i:FindFirstChild(part) if not n then error("no "..part.." in "..p) end i=n end return i end
at("ServerScriptService/Shop/Prices").Parent = at("ServerScriptService/Shop/Note")
at("ServerScriptService/Bank/Prices").Source = "return 22\n"

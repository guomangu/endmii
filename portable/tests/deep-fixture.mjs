export function deepFiles(){
  const files=[]
  function add(id,name,parent='',folder=true){ files.push({id,name,parent,folder}) }
  add('drive','drive')
  add('anime','Animes','drive')
  add('pack','ghost in the shell (1995-2015) - 4 movies, 2 complete series, 4 ovas - 720p dual audio x264','anime')
  add('sac','b. stand alone complex (2002-06)','pack')
  add('ova','ghost in the shell (s.a.c) - the laughing man ova (2005 - 720p dual audio).mkv','sac',false)
  add('films','a. movies','pack')
  add('film','Ghost.in.the.Shell.1995.mkv','films',false)
  for(const n of [3,1,2]) add('ep'+n,'Ghost.in.the.Shell.Stand.Alone.Complex.S01E0'+n+'.mkv','sac',false)
  return files
}

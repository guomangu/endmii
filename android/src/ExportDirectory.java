package app.guuu.android;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.system.Os;
import android.system.OsConstants;
import java.util.regex.Pattern;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ExecutorService;
import org.json.*;

/** Export only. No listing, generic deletion, overwrite or persistent URI grant. */
final class ExportDirectory {
    static final int PICK=609;
    private static final int BLOCK=131072, LIMIT=64*1024*1024;
    private static final String DIR=Document.MIME_TYPE_DIR;
    private final Activity owner;
    private final ContentResolver resolver;
    private final ExecutorService io;
    private volatile WebMessagePort port;
    private JSONObject pending;
    private final Map<String,Tree> trees=new HashMap<>();

    ExportDirectory(Activity owner, ExecutorService io){
        this.owner=owner; this.io=io; resolver=owner.getContentResolver();
    }
    void attach(WebView view,String origin){
        if(port!=null)return;
        WebMessagePort[] pair=view.createWebMessageChannel();
        port=pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort channel,WebMessage message){
                String raw=message.getData();
                if(channel!=port || !(origin+"/portable/").equals(view.getUrl()) || raw==null || raw.length()>220000)return;
                try{
                    JSONObject q=new JSONObject(raw);
                    require(q.getString("id").matches("[A-Za-z0-9_-]{1,128}"));
                    if("pick".equals(q.optString("op"))){
                        if(pending!=null || !"export".equals(q.optString("mode"))){
                            reply(channel,q,null,"NotAllowedError");return;
                        }
                        pending=q;
                        try{owner.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION),PICK);}
                        catch(RuntimeException e){pending=null;reply(channel,q,null,"AbortError");}
                    }else io.execute(()->run(channel,q,null));
                }catch(Exception ignored){}
            }
        });
        view.postWebMessage(new WebMessage("guuu-files",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }
    void result(Uri uri){
        WebMessagePort channel=port;
        JSONObject q=pending;
        pending=null;
        if(channel==null||q==null)return;
        if(uri==null)reply(channel,q,null,"AbortError");
        else io.execute(()->run(channel,q,uri));
    }
    void close(){
        if(port==null)return;
        port.close();port=null;pending=null;
        io.execute(()->{for(Tree tree:trees.values())tree.release();trees.clear();});
    }
    private void reply(WebMessagePort channel,JSONObject q,JSONObject value,String error){
        owner.runOnUiThread(()->{
            if(channel!=port)return;
            try{
                JSONObject r=value==null?new JSONObject():value;
                r.put("id",q.get("id")).put("ok",error==null).put("error",error);
                channel.postMessage(new WebMessage(r.toString().replace("\\/","/")));
            }catch(Exception ignored){}
        });
    }
    private static void require(boolean valid)throws IOException{
        if(!valid)throw new IOException();
    }
    private static String hash(String value)throws Exception{
        return Base64.encodeToString(MessageDigest.getInstance("SHA-256")
            .digest(value.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP|Base64.URL_SAFE);
    }
    private void run(WebMessagePort ch,JSONObject q,Uri uri){
        if(ch!=port)return;
        try{
            JSONObject response=new JSONObject();
            if(uri!=null){
                require("content".equals(uri.getScheme())&&DocumentsContract.isTreeUri(uri)&&trees.size()<8);
                String token=UUID.randomUUID().toString();
                trees.put(token,new Tree(uri));
                response.put("token",token);
            }else{
                String token=q.getString("token");
                Tree tree=trees.get(token);
                require(tree!=null);
                if("release".equals(q.getString("op")))trees.remove(token).release();
                else tree.execute(q,response);
            }
            reply(ch,q,response,null);
        }catch(Missing e){reply(ch,q,null,"NotFoundError");}
        catch(Conflict e){reply(ch,q,null,"InvalidModificationError");}
        catch(Exception e){reply(ch,q,null,"NotAllowedError");}
    }
    private static final class Missing extends IOException {}
    private static final class Conflict extends IOException {}
    private static final Pattern BAD=Pattern.compile("[\\p{Cntrl}\\p{Zl}\\p{Zp}/\\\\:*?\"<>|]");
    private static void segment(String name)throws IOException{
        require(!name.trim().isEmpty() && !name.endsWith(".") && !name.endsWith(" ") &&
            name.getBytes(StandardCharsets.UTF_8).length<=255 &&
            !BAD.matcher(name).find());
    }
    private static boolean marker(String name){return name.matches("[.]guuu-[a-f0-9]{64}[.]resume");}
    private static final class AppendApi30 {
        static void verify(ParcelFileDescriptor fd)throws Exception {
            require((Os.fcntlInt(fd.getFileDescriptor(),OsConstants.F_GETFL,0)&OsConstants.O_APPEND)!=0);
        }
    }
    private final class Writer {
        final long base;
        final RandomAccessFile buffer;
        Writer(long base)throws IOException{
            this.base=base;
            File file=File.createTempFile("export-",null,owner.getCacheDir());
            buffer=new RandomAccessFile(file,"rw");
            if(!file.delete()){buffer.close();throw new IOException();}
        }
        void discard(){try{buffer.close();}catch(IOException ignored){}}
    }
    private final class Tree {
        final Uri root;
        final Map<String,Writer> writers=new HashMap<>();
        final Set<String> approved=new HashSet<>();
        final Map<String,Uri> paths=new HashMap<>();
        final Map<String,String> links=new HashMap<>();
        Tree(Uri tree){
            root=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
        }
        void release(){
            for(Writer writer:writers.values())writer.discard();
            writers.clear();
        }
        Uri child(Uri dir,String name,boolean folder,boolean create)throws Exception{
            String key=dir.toString()+"/"+name;
            if(paths.containsKey(key)){
                if(create&&!folder)throw new Conflict();
                return paths.get(key);
            }
            Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(dir,DocumentsContract.getDocumentId(dir));
            Uri found=null;
            try(Cursor c=resolver.query(children,new String[]{Document.COLUMN_DISPLAY_NAME,
                Document.COLUMN_DOCUMENT_ID,Document.COLUMN_MIME_TYPE},null,null,null)){
                require(c!=null);
                while(c.moveToNext()){
                    if(!name.equalsIgnoreCase(c.getString(0)))continue;
                    if(found!=null||!name.equals(c.getString(0))||folder!=DIR.equals(c.getString(2))
                        ||create&&!folder)throw new Conflict();
                    found=DocumentsContract.buildDocumentUriUsingTree(dir,c.getString(1));
                }
            }
            if(found==null){
                if(!create)throw new Missing();
                found=DocumentsContract.createDocument(resolver,dir,folder?DIR:"application/octet-stream",name);
                require(found!=null&&root.getAuthority().equals(found.getAuthority()));
                try(Cursor c=resolver.query(found,new String[]{Document.COLUMN_DISPLAY_NAME},null,null,null)){
                    require(c!=null&&c.moveToFirst()&&name.equals(c.getString(0)));
                }
            }
            paths.put(key,found);
            return found;
        }
        JSONObject info(Uri file,String name)throws Exception{
            try(Cursor c=resolver.query(file,new String[]{Document.COLUMN_DISPLAY_NAME,Document.COLUMN_SIZE,
                Document.COLUMN_LAST_MODIFIED,Document.COLUMN_MIME_TYPE},null,null,null)){
                require(c!=null&&c.moveToFirst()&&name.equals(c.getString(0))&&!DIR.equals(c.getString(3))
                    &&!c.isNull(1)&&!c.isNull(2)&&c.getLong(2)>0);
                return new JSONObject().put("size",c.getLong(1)).put("lastModified",c.getLong(2));
            }
        }
        SharedPreferences store(String key){
            return owner.getSharedPreferences("export-"+key.substring(0,2),Context.MODE_PRIVATE);
        }
        void save(String key,JSONObject value)throws Exception{
            require(store(key).edit().putString(key,value.toString()).commit());
        }
        void execute(JSONObject q,JSONObject out)throws Exception{
            JSONArray path=q.getJSONArray("path");
            require(path.length()>0&&path.length()<=65);
            Uri dir=root;
            for(int i=0;i<path.length()-1;i++){
                String part=path.getString(i);segment(part);
                dir=child(dir,part,true,false);
            }
            String name=path.getString(path.length()-1), op=q.getString("op");
            segment(name);
            if(op.equals("mkdir")){child(dir,name,true,true);return;}
            boolean meta=marker(name);
            String key=hash(dir.toString()+"\n"+name);
            String record=store(key).getString(key,null);
            if(op.equals("touch")&&record!=null)throw new Conflict();
            Uri file=meta?null:child(dir,name,false,op.equals("touch"));
            if(op.equals("touch")){
                JSONObject initial=meta?new JSONObject().put("size",0).put("lastModified",System.currentTimeMillis())
                    .put("data",""):info(file,name).put("identity",hash(file.toString()));
                require(initial.getLong("size")==0);
                save(key,initial);approved.add(key);return;
            }
            if(record==null){if(meta)throw new Missing();throw new Conflict();}
            JSONObject state=new JSONObject(record);
            long size=state.getLong("size"), date=state.getLong("lastModified");
            if(!meta&&!op.equals("write")&&!op.equals("abort")){
                JSONObject current=info(file,name);
                if(!hash(file.toString()).equals(state.getString("identity")) ||
                    size!=current.getLong("size")||date!=current.getLong("lastModified"))throw new Conflict();
            }
            if(op.equals("stat")){
                out.put("kind","file").put("size",size).put("lastModified",date);return;
            }
            if(op.equals("authorize")){
                String sibling=q.getString("marker");
                require(!meta&&marker(sibling));
                String markerKey=hash(dir.toString()+"\n"+sibling);
                require(store(markerKey).contains(markerKey)&&(size==q.getLong("offset")||size==q.getLong("prior")));
                approved.add(key);approved.add(markerKey);links.put(markerKey,key);return;
            }
            if(op.equals("read")){
                require(meta||approved.contains(key));
                int len=q.getInt("length");
                long pos=q.getLong("offset");
                require(pos>=0&&len>=0&&len<=BLOCK&&pos<=size-len);
                byte[] bytes=new byte[len];
                if(meta)System.arraycopy(Base64.decode(state.getString("data"),Base64.NO_WRAP),(int)pos,bytes,0,len);
                else try(ParcelFileDescriptor fd=resolver.openFileDescriptor(file,"r");
                    FileInputStream input=new FileInputStream(fd.getFileDescriptor())){
                    input.getChannel().position(pos);
                    new DataInputStream(input).readFully(bytes);
                }
                out.put("data",Base64.encodeToString(bytes,Base64.NO_WRAP));return;
            }
            require(approved.contains(key));
            if(op.equals("remove")){
                String target=q.getString("target");segment(target);
                String dest=hash(dir.toString()+"\n"+target);
                require(meta&&approved.contains(dest)&&(!links.containsKey(key)||dest.equals(links.get(key))));
                require(store(key).edit().remove(key).commit());
                require(store(dest).edit().remove(dest).commit());
                approved.remove(key);approved.remove(dest);return;
            }
            if(op.equals("begin")){
                long base=q.getLong("offset");
                require(writers.size()<2&&!writers.containsKey(key)&&base==(meta?0:size)
                    &&(size==0||meta||q.getBoolean("keepExistingData")));
                writers.put(key,new Writer(base));return;
            }
            Writer writer=writers.get(key);
            require(writer!=null);
            if(op.equals("write")){
                byte[] data=Base64.decode(q.getString("data"),Base64.NO_WRAP);
                require(data.length<=BLOCK&&writer.buffer.length()+data.length<=(meta?65536:LIMIT)
                    &&q.getLong("offset")==writer.base+writer.buffer.length());
                writer.buffer.write(data);return;
            }
            require(op.equals("abort")||op.equals("close"));
            writers.remove(key);
            try{
                if(op.equals("abort"))return;
                writer.buffer.seek(0);
                if(meta){
                    byte[] data=new byte[(int)writer.buffer.length()];
                    writer.buffer.readFully(data);
                    save(key,new JSONObject().put("size",data.length).put("lastModified",System.currentTimeMillis())
                        .put("data",Base64.encodeToString(data,Base64.NO_WRAP)));
                }else{
                    require(writer.base==size&&size+writer.buffer.length()<=2L*1024*1024*1024*1024);
                    try(ParcelFileDescriptor fd=resolver.openFileDescriptor(file,"wa");
                        FileOutputStream output=new FileOutputStream(fd.getFileDescriptor())){
                        require(fd.getStatSize()==size&&info(file,name).getLong("lastModified")==date);
                        if(android.os.Build.VERSION.SDK_INT>=30)AppendApi30.verify(fd);
                        byte[] block=new byte[BLOCK];
                        int n;
                        while((n=writer.buffer.read(block))!=-1)output.write(block,0,n);
                        output.getFD().sync();
                    }
                    JSONObject after=info(file,name);
                    require(after.getLong("size")==size+writer.buffer.length());
                    save(key,after.put("identity",hash(file.toString())));
                }
            }finally{writer.discard();}
        }
    }
}

package app.guuu.android;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.ExecutorService;

/** Port transferred only to the packaged main frame. All data files are ciphertext. */
final class BackupDirectory {
    static final int PICK=605;
    private static final int MAX=8*1024*1024;
    private static final String DIR=Document.MIME_TYPE_DIR;
    private final Activity owner;
    private final ContentResolver resolver;
    private final ExecutorService io;
    private WebMessagePort port;
    private String[] pending;
    private Uri tree, root;
    private String token;
    private boolean writable;
    BackupDirectory(Activity owner, ExecutorService io) {
        this.owner=owner; this.io=io; resolver=owner.getContentResolver();
    }
    void attach(WebView view, String origin) {
        if(port!=null)return;
        WebMessagePort[] pair=view.createWebMessageChannel();
        port=pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                String raw=message.getData();
                if(raw==null||raw.length()>12*1024*1024)return;
                String[] args=raw.split(" ",5);
                if(args.length!=5||!args[0].matches("[a-f0-9]{64}")||!args[1].matches("[a-f0-9]{64}"))return;
                if(args[2].equals("open")||args[2].equals("create")){
                    if(pending!=null||!args[3].matches("GUUU-[a-f0-9]{64}")){reply(args,"error");return;}
                    pending=args;
                    try{owner.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE),PICK);}
                    catch(RuntimeException e){pending=null;reply(args,"error");}
                }else if(port!=null)io.execute(()->run(args,null));
            }
        });
        view.postWebMessage(new WebMessage("guuu-directory",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }
    void result(Uri uri){
        String[] args=pending;
        pending=null;
        if(args!=null&&port!=null)io.execute(()->run(args,uri));
    }
    void close(){if(port!=null)port.close();port=null;pending=null;}
    private void reply(String[] args,String value){
        owner.runOnUiThread(()->{if(port!=null)port.postMessage(new WebMessage(args[0]+" "+value));});
    }
    private Cursor children(Uri parent)throws IOException{
        Uri uri=DocumentsContract.buildChildDocumentsUriUsingTree(tree,DocumentsContract.getDocumentId(parent));
        Cursor rows=resolver.query(uri,new String[]{Document.COLUMN_DISPLAY_NAME,Document.COLUMN_DOCUMENT_ID,Document.COLUMN_MIME_TYPE},null,null,null);
        if(rows==null)throw new IOException();
        return rows;
    }
    private Uri child(Uri parent,String name,boolean dir,boolean create)throws IOException{
        try(Cursor rows=children(parent)){
            while(rows.moveToNext())if(name.equals(rows.getString(0))){
                if(dir!=DIR.equals(rows.getString(2)))throw new IOException();
                return DocumentsContract.buildDocumentUriUsingTree(tree,rows.getString(1));
            }
        }
        if(!create)return null;
        Uri value=DocumentsContract.createDocument(resolver,parent,DIR,name);
        if(value==null)throw new IOException();
        return value;
    }
    private String list()throws IOException{
        Uri journal=child(root,"journal",true,false);
        if(journal==null)return "";
        StringBuilder out=new StringBuilder();
        try(Cursor dirs=children(journal)){
            while(dirs.moveToNext()){
                String shard=dirs.getString(0);
                if(shard==null||!shard.matches("[a-f0-9]{2}"))continue;
                Uri part=DocumentsContract.buildDocumentUriUsingTree(tree,dirs.getString(1));
                try(Cursor files=children(part)){
                    while(files.moveToNext()){
                        String file=files.getString(0);
                        if(file!=null&&file.matches("[a-f0-9]{64}"))out.append("journal/").append(shard).append('/').append(file).append('\n');
                        if(out.length()>1024*1024)throw new IOException();
                    }
                }
            }
        }
        return out.toString();
    }
    private void run(String[] a,Uri chosen){
        try{
            String op=a[2],path=a[3];
            if(op.equals("open")||op.equals("create")){
                token=null;root=null;tree=chosen;
                if(tree==null||!"content".equals(tree.getScheme())||!DocumentsContract.isTreeUri(tree))throw new IOException();
                writable=op.equals("create");
                root=child(DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree)),path,true,writable);
                if(root==null)throw new IOException();
                token=a[1]; reply(a,"ok");return;
            }
            if(!a[1].equals(token)||root==null)throw new IOException();
            if(op.equals("list")&&path.equals("journal")){reply(a,list());return;}
            boolean put=op.equals("put")&&writable;
            if(!put&&!op.equals("get"))throw new IOException();
            if(!path.matches("account[.]key|journal/[a-f0-9]{2}/[a-f0-9]{64}|data/[a-f0-9]{2}/[a-f0-9]{64}/[0-9]{1,10}/[0-9]{1,12}"))throw new IOException();
            String[] parts=path.split("/");
            Uri parent=root;
            for(int i=0;i<parts.length-1;i++){
                parent=child(parent,parts[i],true,put);
                if(parent==null){reply(a,"missing");return;}
            }
            String name=parts[parts.length-1];
            Uri file=child(parent,name,false,false);
            if(!put){
                if(file==null){reply(a,"missing");return;}
                int max=Integer.parseInt(a[4]);
                if(max<0||max>MAX)throw new IOException();
                try(InputStream input=resolver.openInputStream(file); ByteArrayOutputStream data=new ByteArrayOutputStream()){
                    byte[] buf=new byte[65536];int n;
                    while((n=input.read(buf))!=-1){
                        if(data.size()+n>max)throw new IOException();
                        data.write(buf,0,n);
                    }
                    reply(a,Base64.encodeToString(data.toByteArray(),Base64.NO_WRAP));
                }
                return;
            }
            if(file!=null){reply(a,"exists");return;}
            byte[] data=Base64.decode(a[4],Base64.NO_WRAP);
            if(data.length==0||data.length>MAX)throw new IOException();
            Uri tmp=DocumentsContract.createDocument(resolver,parent,"application/octet-stream","part-"+UUID.randomUUID());
            if(tmp==null)throw new IOException();
            try(OutputStream output=resolver.openOutputStream(tmp,"wt")){output.write(data);}
            if(child(parent,name,false,false)!=null||DocumentsContract.renameDocument(resolver,tmp,name)==null||
                child(parent,name,false,false)==null)throw new IOException();
            reply(a,"ok");
        }catch(Exception e){reply(a,"error");}
    }
}

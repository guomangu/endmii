package app.guuu.android;

import java.io.ByteArrayInputStream;
import java.io.IOException;

public class JournalPolicyTest {
    public static void main(String[] args) throws Exception {
        String hex = "a".repeat(64);
        String url = "https://abc.s3.us-east-1.idrivee2.com/guuu-portable-v1/"+hex+"/journal/"+hex;
        String date = "20261217T111213Z";
        String auth = "AWS4-HMAC-SHA256 Credential=TESTKEY123/20261217/us-east-1/s3/aws4_request, "
            + "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="+hex;
        if (!JournalPolicy.accepts(url,date,auth)) throw new AssertionError();
        for (String bad : new String[]{url+"?x",url+"#x",url+"\n",url.replace("https","http"),
            url.replace("abc","xyz@abc"),url.replace(".com",".com.evil"),url.replace("journal","data"),
            url.replace("journal","../journal"),url.substring(0,url.length()-1)})
            if (JournalPolicy.accepts(bad,date,auth)) throw new AssertionError();
        for (String bad : new String[]{auth+"\r\nCookie: abc",auth.replace("host","x"),auth+"f",
            auth.replace("20261217","20261218")})
            if (JournalPolicy.accepts(url,date,bad)) throw new AssertionError();
        if (JournalPolicy.accepts(url,date.replace("11","25"),auth)) throw new AssertionError();
        byte[] full = new byte[16384];
        java.util.Arrays.fill(full,(byte)255);
        String payload = java.util.Base64.getEncoder().encodeToString(full);
        if (JournalPolicy.response(9007199254740991L,200,payload).length()>22000) throw new AssertionError();
        for (int n : new int[]{0,16384,16385}) {
            try {
                byte[] result=JournalPolicy.read(new ByteArrayInputStream(new byte[n]),System.nanoTime()+1000000000L);
                if (n>16384 || result.length!=n) throw new AssertionError();
            } catch (IOException expected) { if (n<=16384) throw expected; }
        }
    }
}

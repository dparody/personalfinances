import java.io.*;
import java.util.*;
import java.util.zip.GZIPOutputStream;
import com.healthmarketscience.jackcess.*;
import com.healthmarketscience.jackcess.crypt.CryptCodecProvider;
import com.healthmarketscience.jackcess.util.MemFileChannel;

/** Read one MSISAM database from standard input, without creating a disk copy. */
public final class MoneyReader {
  static void str(Writer out, String s) throws IOException {
    out.write('"');
    for (int i=0;i<s.length();i++) {
      char c=s.charAt(i);
      if(c=='"'||c=='\\')out.write('\\');
      if(c<32 || Character.isSurrogate(c))out.write(String.format("\\u%04x",(int)c));
      else out.write(c);
    }
    out.write('"');
  }
  static void value(Writer out,Object v) throws IOException {
    if(v instanceof byte[] b)str(out,Base64.getEncoder().encodeToString(b));
    else if(v instanceof Integer || v instanceof Short || v instanceof Boolean || v instanceof Byte
       || v instanceof Double d && Double.isFinite(d) || v instanceof Float f && Float.isFinite(f))out.write(v.toString());
    else str(out,v.toString());
  }
  // The Windows launcher sends the database length, so never wait for pipe
  // closure to determine whether the final block has been received.
  static InputStream input(String[] args) throws IOException {
    if(args.length == 0) return System.in;
    int length=Integer.parseInt(args[0]);
    if(length<=0 || length>128*1024*1024) throw new IOException("Invalid length");
    byte[] data=new byte[length];
    new DataInputStream(System.in).readFully(data);
    return new ByteArrayInputStream(data);
  }
  public static void main(String[] args) throws Exception {
    Locale.setDefault(Locale.UK);
    try(MemFileChannel channel=MemFileChannel.newChannel(input(args),"r");
        Database db=new DatabaseBuilder().setChannel(channel).setReadOnly(true).setCodecProvider(new CryptCodecProvider()).open();
        Writer out=new BufferedWriter(new OutputStreamWriter(new GZIPOutputStream(System.out),"UTF-8"))) {
      out.write("[{");
      boolean first=true;
      for(String name:db.getTableNames()){
        Table table=db.getTable(name);
        if(!first)out.write(',');
        first=false;str(out,name);out.write(":[");
        int count=0;
        for(Row row:table){
          if(count++>0)out.write(',');
          out.write('{');boolean sep=false;
          for(var f:row.entrySet()){
            if(f.getValue()==null)continue;
            if(sep)out.write(',');
            sep=true;str(out,f.getKey());out.write(':');value(out,f.getValue());
          }
          out.write('}');
        }
        if(count!=table.getRowCount())throw new IOException("Incomplete table");
        out.write(']');
      }
      out.write("},{");first=true;
      for(String name:db.getTableNames()){
        if(!first)out.write(',');
        first=false;str(out,name);out.write(":{");boolean sep=false;
        for(Column c:db.getTable(name).getColumns()){
          if(sep)out.write(',');
          sep=true;str(out,c.getName());out.write(':');str(out,c.getType().toString());
        }
        out.write('}');
      }
      out.write("}]");
    }
  }
}

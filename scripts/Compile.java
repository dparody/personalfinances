import javax.tools.ToolProvider;

/** Launch via java so Java and the compiler always come from the same JDK. */
class Compile {
    public static void main(String[] args) {
        var compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("Install JDK 21 or newer.");
        System.exit(compiler.run(null, null, null, "-source", "21", "-target", "21", "-encoding", "UTF-8",
            "-proc:none", "-classpath", args[0], "-d", args[1], "reader/MoneyReader.java"));
    }
}

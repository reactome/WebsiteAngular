import psidev.psi.mi.tab.model.builder.MitabParserUtils;
import java.util.*;

/** Prints psimitab 1.8.6's own split of each case given on stdin, one per line: mode<TAB>input. */
public class MitabProbe {
  public static void main(String[] a) throws Exception {
    Scanner in = new Scanner(System.in, "UTF-8");
    while (in.hasNextLine()) {
      String[] p = in.nextLine().split("\t", 2);
      String mode = p[0], s = p[1].replace("\\t", "\t");
      try {
        Object r;
        switch (mode) {
          case "split|": r = Arrays.asList(MitabParserUtils.quoteAwareSplit(s, new char[]{'|'}, false)); break;
          case "split|q": r = Arrays.asList(MitabParserUtils.quoteAwareSplit(s, new char[]{'|'}, true)); break;
          case "split:()": r = Arrays.asList(MitabParserUtils.quoteAwareSplit(s, new char[]{':', '(', ')'}, true)); break;
          case "splittab": r = Arrays.asList(MitabParserUtils.quoteAwareSplit(s, new char[]{'\t'}, false)); break;
          case "xref": { StringBuilder b = new StringBuilder(); for (var x : MitabParserUtils.splitCrossReferences(s)) b.append(x.getDatabase()+"|"+x.getIdentifier()+"|"+x.getText()+";"); r = b; break; }
          case "conf": { StringBuilder b = new StringBuilder(); for (var x : MitabParserUtils.splitConfidences(s)) b.append(x.getType()+"|"+x.getValue()+"|"+x.getText()+";"); r = b; break; }
          default: r = "?";
        }
        System.out.println(mode + "\t" + p[1] + "\t=> " + r);
      } catch (Throwable e) { System.out.println(mode + "\t" + p[1] + "\t=> THROWS " + e.getClass().getSimpleName() + ": " + e.getMessage()); }
    }
  }
}

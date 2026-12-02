import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/** For sets of accession-like keys put one by one: the input order, then ConcurrentHashMap's iteration order. */
public class ChmOrder {
  public static void main(String[] args) {
    SplittableRandom r = new SplittableRandom(20261128L);
    String letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    int[] sizes = {1, 2, 5, 9, 10, 11, 12, 13, 20, 23, 24, 25, 40, 47, 48, 49, 60, 95, 96, 97, 150, 191, 192, 193, 250};
    StringBuilder out = new StringBuilder();
    for (int round = 0; round < 6; round++) {
      for (int size : sizes) {
        LinkedHashSet<String> keys = new LinkedHashSet<>();
        while (keys.size() < size) {
          StringBuilder k = new StringBuilder();
          k.append("OPQ".charAt(r.nextInt(3))).append(r.nextInt(10));
          for (int i = 0; i < 3; i++) k.append(alnum.charAt(r.nextInt(alnum.length())));
          k.append(r.nextInt(10));
          keys.add(k.toString());
        }
        ConcurrentHashMap<String, Integer> map = new ConcurrentHashMap<>();
        for (String k : keys) map.put(k, 1);
        out.append(String.join(",", keys)).append(' ').append(String.join(",", map.keySet())).append('\n');
      }
    }
    System.out.print(out);
  }
}

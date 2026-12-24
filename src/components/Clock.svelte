<script lang="ts">
  import { onMount } from "svelte";
  import { everySecond, serverNow } from "../lib/clock";
  import { clockTime } from "../lib/format";

  let time = $state(clockTime(serverNow()));

  onMount(() => everySecond((now) => (time = clockTime(now))));
</script>

<span class="clock">{time}</span>

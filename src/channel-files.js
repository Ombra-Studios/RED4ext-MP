// One writer per data directory. Each rename commits one complete channel snapshot.
function createChannelFileStore(fs, path, directory) {
  const maxBytes = 65536;
  const root = path.resolve(directory);
  const channelPattern = /^([a-z][a-z0-9_-]{0,63}):([a-z][a-z0-9_]{0,31})$/;

  function target(id) {
    const match = typeof id === "string" && channelPattern.exec(id);
    if (!match) throw Error("Invalid persistent channel ID");
    // Prefix keeps device names such as CON valid on Windows.
    return path.join(root, "channel-" + match[1] + "." + match[2] + ".json");
  }

  return Object.freeze({
    read(id) {
      const file = target(id);
      let stat;
      try {
        stat = fs.lstatSync(file);
      } catch (error) {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }
      if (!stat.isFile() || stat.size > maxBytes) throw Error("Invalid channel file: " + id);
      return JSON.parse(fs.readFileSync(file, "utf8"));
    },

    write(id, snapshot) {
      const file = target(id);
      const contents = JSON.stringify(snapshot) + "\n";
      fs.mkdirSync(root, {recursive:true, mode:0o700});
      const temporary = file + "." + Math.random().toString(36).slice(2) + ".tmp";
      const fd = fs.openSync(temporary, "wx", 0o600);
      let committed = false;
      try {
        try {
          fs.writeFileSync(fd, contents, "utf8");
          if (fs.fstatSync(fd).size > maxBytes) throw Error("Channel file exceeds limit: " + id);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(temporary, file);
        committed = true;
      } finally {
        if (!committed) fs.unlinkSync(temporary);
      }
    }
  });
}

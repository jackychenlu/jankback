// Teacup Rush: catch the falling cups on a tray. Left and right move it, or drag with the pointer.
// The score sometimes turns into "Infinity". Players report it; nobody on the team has seen it.
const W = 480
const H = 320

new Phaser.Game({
  type: window.EXAMPLE_RENDERER ?? Phaser.AUTO, width: W, height: H, backgroundColor: '#20242b', banner: false,
  physics: { default: 'arcade', arcade: { gravity: { y: 160 } } },
  scene: {
    preload() { this.load.json('shop', 'shop.json') },
    create() {
      const draw = this.make.graphics({ add: false })
      draw.fillStyle(0xf0e6d2).fillRoundedRect(0, 0, 22, 18, 6).generateTexture('cup', 22, 18)
      draw.clear().fillStyle(0xc96f4a).fillRect(0, 0, 90, 10).generateTexture('tray', 90, 10)
      const shop = this.cache.json.get('shop')
      this.tray = this.physics.add.image(W / 2, H - 30, 'tray').setImmovable(true).setCollideWorldBounds(true)
      this.tray.body.allowGravity = false
      this.cups = this.physics.add.group()
      this.score = 0
      this.lastCatch = 0
      this.label = this.add.text(12, 10, '0', { fontSize: '20px', color: '#f0e6d2' })
      this.time.addEvent({ delay: shop.every, repeat: shop.cups, callback: () => {
        for (let i = Math.random() < 0.3 ? 2 : 1; i > 0; i--) { // now and then, two at once
          const cup = this.cups.create(30 + Math.random() * (W - 60), -10, 'cup')
          cup.setVelocityY(shop.fall[0] + Math.random() * (shop.fall[1] - shop.fall[0]))
          cup.setAngularVelocity(Math.random() * 200 - 100)
        }
      } })
      this.physics.add.overlap(this.tray, this.cups, (_, cup) => {
        cup.destroy()
        this.score += 10 + Math.round(2000 / (this.time.now - this.lastCatch)) // the bug: two cups in one frame
        this.lastCatch = this.time.now
        this.label.setText(String(this.score))
      })
      this.keys = this.input.keyboard.createCursorKeys()
      this.input.on('pointermove', (pointer) => { if (pointer.isDown) this.tray.x = pointer.x })
      window.jankback?.watch('score', () => this.score)
      window.jankback?.watch('tray.x', () => this.tray.x)
      window.jankback?.watch('cups', () => this.cups.getLength())
    },
    update() {
      if (!this.tray) return
      this.tray.setVelocityX((this.keys.right.isDown - this.keys.left.isDown) * 320)
      for (const cup of this.cups.getChildren().slice()) if (cup.y > H + 20) cup.destroy()
    },
  },
})

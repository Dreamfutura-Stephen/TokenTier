document.addEventListener('DOMContentLoaded', () => {
    // 1. Navbar Scroll Effect
    const navbar = document.getElementById('navbar');
    window.addEventListener('scroll', () => {
      if (window.scrollY > 20) {
        navbar.classList.add('scrolled');
      } else {
        navbar.classList.remove('scrolled');
      }
    });
  
    // 2. Smooth Scrolling for Anchor Links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
      anchor.addEventListener('click', function (e) {
        e.preventDefault();
        const targetId = this.getAttribute('href');
        if (targetId === '#') return;
        
        const targetElement = document.querySelector(targetId);
        if (targetElement) {
          window.scrollTo({
            top: targetElement.offsetTop - 80, // Offset for navbar
            behavior: 'smooth'
          });
        }
      });
    });
  
    // 3. Network Canvas Animation (Hero Section)
    const canvas = document.getElementById('networkCanvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      let width, height;
      let particles = [];
      
      const resize = () => {
        width = canvas.parentElement.offsetWidth;
        height = canvas.parentElement.offsetHeight;
        canvas.width = width;
        canvas.height = height;
      };
      
      window.addEventListener('resize', resize);
      resize();
      
      class Particle {
        constructor() {
          this.x = Math.random() * width;
          this.y = Math.random() * height;
          this.vx = (Math.random() - 0.5) * 1;
          this.vy = (Math.random() - 0.5) * 1;
          this.size = Math.random() * 2 + 1;
          this.color = Math.random() > 0.5 ? '#3B82F6' : '#6EE7B7';
        }
        
        update() {
          this.x += this.vx;
          this.y += this.vy;
          
          if (this.x < 0 || this.x > width) this.vx *= -1;
          if (this.y < 0 || this.y > height) this.vy *= -1;
        }
        
        draw() {
          ctx.beginPath();
          ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
          ctx.fillStyle = this.color;
          ctx.globalAlpha = 0.5;
          ctx.fill();
        }
      }
      
      // Initialize particles
      for (let i = 0; i < 50; i++) {
        particles.push(new Particle());
      }
      
      // Node positions relative to canvas center
      const nodes = [
        { x: 0.5, y: 0.5 },    // Center
        { x: 0.2, y: 0.2 },    // TL
        { x: 0.8, y: 0.2 },    // TR
        { x: 0.2, y: 0.8 },    // BL
        { x: 0.8, y: 0.8 }     // BR
      ];
      
      let dataPackets = [];
      
      class DataPacket {
        constructor(startNode, endNode, color) {
          this.sx = startNode.x * width;
          this.sy = startNode.y * height;
          this.ex = endNode.x * width + (Math.random() - 0.5)*20;
          this.ey = endNode.y * height + (Math.random() - 0.5)*20;
          this.progress = 0;
          this.speed = 0.01 + Math.random() * 0.02;
          this.color = color;
        }
        
        update() {
          this.progress += this.speed;
          return this.progress >= 1;
        }
        
        draw() {
          const x = this.sx + (this.ex - this.sx) * this.progress;
          const y = this.sy + (this.ey - this.sy) * this.progress;
          
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fillStyle = this.color;
          ctx.globalAlpha = 1;
          ctx.shadowBlur = 10;
          ctx.shadowColor = this.color;
          ctx.fill();
          
          // Reset shadow
          ctx.shadowBlur = 0;
        }
      }
      
      const drawConnections = () => {
        const center = { x: width * 0.5, y: height * 0.5 };
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        
        nodes.forEach((node, i) => {
          if (i === 0) return; // Skip center to center
          const nx = node.x * width;
          const ny = node.y * height;
          
          ctx.beginPath();
          ctx.moveTo(center.x, center.y);
          ctx.lineTo(nx, ny);
          ctx.stroke();
        });
      };
      
      const generatePackets = () => {
        if (Math.random() > 0.9) {
          const targetIdx = Math.floor(Math.random() * 4) + 1;
          const isIncoming = Math.random() > 0.5;
          const start = isIncoming ? nodes[targetIdx] : nodes[0];
          const end = isIncoming ? nodes[0] : nodes[targetIdx];
          const color = isIncoming ? '#6EE7B7' : '#3B82F6';
          
          dataPackets.push(new DataPacket(start, end, color));
        }
      };
      
      const animate = () => {
        ctx.clearRect(0, 0, width, height);
        
        // Draw static connections
        drawConnections();
        
        // Update and draw background particles
        particles.forEach(p => {
          p.update();
          p.draw();
        });
        
        // Connect nearby particles
        for(let i=0; i<particles.length; i++) {
          for(let j=i+1; j<particles.length; j++) {
            const dx = particles[i].x - particles[j].x;
            const dy = particles[i].y - particles[j].y;
            const dist = Math.sqrt(dx*dx + dy*dy);
            
            if(dist < 100) {
              ctx.beginPath();
              ctx.moveTo(particles[i].x, particles[i].y);
              ctx.lineTo(particles[j].x, particles[j].y);
              ctx.strokeStyle = `rgba(59, 130, 246, ${0.2 - dist/500})`;
              ctx.lineWidth = 0.5;
              ctx.stroke();
            }
          }
        }
        
        // Generate and draw data packets (simulating tokens)
        generatePackets();
        
        for (let i = dataPackets.length - 1; i >= 0; i--) {
          const isDone = dataPackets[i].update();
          if (isDone) {
            dataPackets.splice(i, 1);
          } else {
            dataPackets[i].draw();
          }
        }
        
        requestAnimationFrame(animate);
      };
      
      animate();
    }
  
    // 4. Number Animation (Intersection Observer)
    const stats = document.querySelectorAll('.stat-value[data-target]');
    
    const animateNumbers = (entries, observer) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const element = entry.target;
          const target = parseInt(element.getAttribute('data-target'));
          let current = 0;
          const duration = 1500;
          const stepTime = 50;
          const steps = duration / stepTime;
          const increment = target / steps;
          
          const timer = setInterval(() => {
            current += increment;
            if (current >= target) {
              element.innerText = target;
              clearInterval(timer);
            } else {
              element.innerText = Math.ceil(current);
            }
          }, stepTime);
          
          observer.unobserve(element);
        }
      });
    };
    
    const statsObserver = new IntersectionObserver(animateNumbers, { threshold: 0.5 });
    stats.forEach(stat => statsObserver.observe(stat));
  
    // 5. Tier Card Metric Bars Animation
    const tierCards = document.querySelectorAll('.tier-card');
    
    const animateBars = (entries, observer) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const card = entry.target;
          const fills = card.querySelectorAll('.metric-fill');
          
          fills.forEach(fill => {
            const width = fill.style.getPropertyValue('--fill');
            // Slight delay for effect
            setTimeout(() => {
              fill.style.width = width;
            }, 300);
          });
          
          observer.unobserve(card);
        }
      });
    };
    
    const barsObserver = new IntersectionObserver(animateBars, { threshold: 0.3 });
    tierCards.forEach(card => barsObserver.observe(card));

    // 6. Modal Interactions
    const modal = document.getElementById('joinModal');
    const btnJoinElements = document.querySelectorAll('#btn-join, .section-cta .btn-primary');
    const modalCloseBtn = document.getElementById('joinModalClose');
    const joinForm = document.getElementById('joinForm');
    
    // Mobile Nav Menu Logic
    const navToggle = document.getElementById('nav-toggle');
    const navLinks = document.querySelector('.nav-links');
    const navActions = document.querySelector('.nav-actions');

    if(navToggle) {
      navToggle.addEventListener('click', () => {
        navLinks.style.display = navLinks.style.display === 'flex' ? 'none' : 'flex';
        navLinks.style.flexDirection = 'column';
        navLinks.style.position = 'absolute';
        navLinks.style.top = '100%';
        navLinks.style.left = '0';
        navLinks.style.width = '100%';
        navLinks.style.background = 'var(--glass-bg)';
        navLinks.style.backdropFilter = 'blur(12px)';
        navLinks.style.padding = '20px';
        navLinks.style.borderBottom = '1px solid var(--border-color)';
        
        navActions.style.display = navActions.style.display === 'flex' ? 'none' : 'flex';
        navActions.style.position = 'absolute';
        navActions.style.top = 'calc(100% + ' + navLinks.offsetHeight + 'px)';
        navActions.style.left = '0';
        navActions.style.width = '100%';
        navActions.style.background = 'var(--glass-bg)';
        navActions.style.padding = '20px';
        navActions.style.justifyContent = 'center';
      });
    }

    const openModal = () => {
      modal.classList.add('active');
    };

    const closeModal = () => {
      modal.classList.remove('active');
    };

    btnJoinElements.forEach(btn => {
      btn.addEventListener('click', openModal);
    });

    modalCloseBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const btn = joinForm.querySelector('button[type="submit"]');
      const originalText = btn.innerText;
      btn.innerText = '提交中...';
      btn.style.opacity = '0.7';
      
      // Simulate API call
      setTimeout(() => {
        btn.innerText = '申请成功！我们会尽快联系您';
        btn.style.background = 'var(--accent-green)';
        btn.style.opacity = '1';
        
        setTimeout(() => {
          closeModal();
          // Reset form
          joinForm.reset();
          btn.innerText = originalText;
          btn.style.background = '';
        }, 2000);
      }, 1000);
    });

    // 7. Whitepaper interaction
    const btnWhitepaperElements = document.querySelectorAll('#btn-whitepaper, .section-cta .btn-outline');
    btnWhitepaperElements.forEach(btn => {
      btn.addEventListener('click', () => {
        const originalText = btn.innerText;
        btn.innerText = '正在生成下载链接...';
        setTimeout(() => {
          btn.innerText = '白皮书 v1.0 敬请期待';
          setTimeout(() => {
            btn.innerText = originalText;
          }, 3000);
        }, 800);
      });
    });

    // 8. Marketplace Data Generator / Fetcher
    const generateMarketNodes = async () => {
      const nodeList = document.getElementById('nodeList');
      if (!nodeList) return;

      let nodes = [];
      try {
        const res = await fetch('http://localhost:4000/nodes');
        if (res.ok) {
          nodes = await res.json();
        } else {
          throw new Error('Fallback');
        }
      } catch (err) {
        // Fallback random generation
        const models = ['Claude 3.5 Sonnet', 'GPT-4o', 'Llama 3 70B', 'Mixtral 8x22B', 'Gemini 1.5 Pro'];
        const avatars = ['🤖', '💻', '⚡️', '🚀', '🔥', '🌐'];
        for (let i = 0; i < 12; i++) {
          nodes.push({
            id: `Peer_${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
            model: models[Math.floor(Math.random() * models.length)],
            avatar: avatars[Math.floor(Math.random() * avatars.length)],
            ratio: (Math.random() * 0.05 + 0.01).toFixed(4),
            delay: Math.floor(Math.random() * 300 + 50),
            score: (Math.random() * 2 + 97).toFixed(1)
          });
        }
      }

      let html = '';
      nodes.forEach(node => {
        html += `
          <div class="node-item">
            <div class="node-info">
              <div class="node-avatar">${node.avatar}</div>
              <div class="node-meta">
                <h4>${node.id}</h4>
                <span class="node-tag">${node.model}</span>
              </div>
            </div>
            <div class="node-stats">
              <div class="stat-col">
                <span class="label">延迟</span>
                <span class="val">${node.delay}ms</span>
              </div>
              <div class="stat-col">
                <span class="label">信誉分</span>
                <span class="val">${node.score}</span>
              </div>
              <div class="stat-col">
                <span class="label">Karma消耗比</span>
                <span class="val price">${node.ratio} R</span>
              </div>
              <button class="btn-primary btn-buy-node" data-name="${node.id}" data-model="${node.model}" data-price="${node.ratio}" style="padding: 6px 16px; font-size: 0.9rem;">连接对等打通</button>
            </div>
          </div>
        `;
      });
      nodeList.innerHTML = html;
      
      // Re-initialize modal logic after rendering new DOM
      initBuyModal();
    };
    
    // 9. Dashboard Chart Generator
    const generateChart = () => {
      const chartArea = document.getElementById('mockChart');
      if (!chartArea) return;
      
      const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      let html = '';
      
      days.forEach(day => {
        // height percentage between 30 and 100
        const height = Math.floor(Math.random() * 70) + 30;
        const val = (height * 0.1).toFixed(1) + 'M';
        html += `
          <div class="chart-bar" style="height: ${height}%" data-val="${val}">
            <div style="position:absolute; bottom:-25px; left:50%; transform:translateX(-50%); font-size:0.8rem; color:var(--text-secondary);">${day}</div>
          </div>
        `;
      });
      
      chartArea.innerHTML = html;
    };

    // 10. Buy Modal Logic
    const initBuyModal = () => {
      const buyModal = document.getElementById('buyModal');
      const buyModalClose = document.getElementById('buyModalClose');
      const buyForm = document.getElementById('buyForm');
      if (!buyModal) return;

      const buyBtns = document.querySelectorAll('.btn-buy-node');
      let currentPrice = 0;
      let currentAmount = 5;

      const updateAmount = () => {
        const total = (currentPrice * currentAmount * 1000).toFixed(2);
        document.getElementById('buyTotalAmount').innerText = `${total} Karma`;
      };

      buyBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
          const name = btn.getAttribute('data-name');
          const model = btn.getAttribute('data-model');
          const price = btn.getAttribute('data-price');
          currentPrice = parseFloat(price);

          document.getElementById('buyNodeName').innerText = name;
          document.getElementById('buyNodeModel').innerText = model;
          document.getElementById('buyNodePrice').innerText = `${price} R / 1K Tks`;
          // Reset amount to 5
          currentAmount = 5;
          const amountBtns = document.querySelectorAll('.buy-amount-btn');
          amountBtns.forEach(b => {
             if (b.getAttribute('data-val') === '5') {
                 b.style.borderColor = 'var(--primary-color)';
                 b.style.background = 'rgba(59,130,246,0.1)';
             } else {
                 b.style.borderColor = 'var(--border-color)';
                 b.style.background = 'transparent';
             }
          });
          updateAmount();

          buyModal.classList.add('active');
        });
      });

      buyModalClose.addEventListener('click', () => {
        buyModal.classList.remove('active');
      });

      buyModal.addEventListener('click', (e) => {
        if (e.target === buyModal) buyModal.classList.remove('active');
      });

      const amountBtns = document.querySelectorAll('.buy-amount-btn');
      amountBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          amountBtns.forEach(b => {
             b.style.borderColor = 'var(--border-color)';
             b.style.background = 'transparent';
          });
          btn.style.borderColor = 'var(--primary-color)';
          btn.style.background = 'rgba(59,130,246,0.1)';
          currentAmount = parseInt(btn.getAttribute('data-val'));
          updateAmount();
        });
      });

      buyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = buyForm.querySelector('button[type="submit"]');
        const originalText = submitBtn.innerText;
        submitBtn.innerText = '链接建立中...';
        submitBtn.style.opacity = '0.7';

        try {
          // Attempting to hit the Go API Gateway natively (Phase 2 feature)
          const nodeName = document.getElementById('buyNodeName').innerText;
          const nodeModel = document.getElementById('buyNodeModel').innerText;
          const response = await fetch('http://localhost:8080/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer test-frontend-auth'
            },
            body: JSON.stringify({
              model: nodeModel,
              messages: [{ role: 'user', content: `Please test connection to ${nodeName}.` }],
              stream: false
            })
          });

          if (!response.ok) {
             throw new Error('Gateway returned non-OK status');
          }
          
          const result = await response.json();
          console.log("Edge Gateway Response:", result);
          
          submitBtn.innerText = '沙盒安全隧道已打通！(API响应成功)';
        } catch (err) {
          console.log("Mocking Sandbox Connection (Go Backend likely offline)", err);
          submitBtn.innerText = '沙盒安全隧道已打通！(Mock)';
        }

        submitBtn.style.opacity = '1';
        submitBtn.style.background = '#10B981';

        setTimeout(() => {
           buyModal.classList.remove('active');
           submitBtn.innerText = originalText;
           submitBtn.style.background = 'var(--accent-green)';
        }, 2000);
      });
    };

    // Run generators
    generateMarketNodes();
    generateChart();
    initBuyModal();
  });
